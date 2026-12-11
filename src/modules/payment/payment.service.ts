import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { PaymentTransaction, Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { nextDocumentNo } from '../../common/document-no.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { Permission } from '../auth/domain/permissions.js';
import { canAccessRecord } from '../auth/domain/record-access.js';
import {
  BOOKING_ACTIVE,
  PAY_PAID,
  PAY_WAITING,
} from '../booking/domain/booking-status.js';
import { snapshotBooking } from '../booking/booking-history.js';
import { lockBooking } from '../booking/booking-lock.js';
import { SettingsService } from '../settings/settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PaymentGateway } from './payment-gateway.js';
import { EventsService } from '../events/events.service.js';
import {
  decideCallback,
  readCallback,
  toCents,
  type GatewayCallback,
} from './domain/kbank-qr.js';
import type { PaymentPurpose, PaymentStatus } from './domain/payment-kind.js';
import { receiptOf } from './domain/receipt.js';
import { departmentOfRoles } from '../auth/domain/roles.js';
import {
  createNotification,
  createNotificationsOnce,
} from '../notification/notification-log.js';
import { employeeRecipients } from '../notification/recipients.js';

export type PaymentView = {
  id: number;
  transactionNo: string;
  purpose: PaymentPurpose;
  amount: number;
  status: PaymentStatus;
  qrPayload: string | null;
  expiresAt: string;
  paidAt: string | null;
  bookingId: string | null; // BookingNo
  receiptNo: string | null;
  // true = ระบบใช้ Payment Gateway จำลอง หน้าเว็บแสดงปุ่มจำลองการชำระได้
  mock: boolean;
  // true = ใช้ QR จริงแต่เปิดปุ่มยืนยันชำระด้วยมือไว้ (PAYMENT_MANUAL_CONFIRM)
  manualConfirm: boolean;
};

type Tx = Prisma.TransactionClient;

// เลขที่ธุรกรรมรันเดือนละ 6 หลัก (ไม่เกิน 999,999 รายการต่อเดือน) — YCS2026-12-000001 ยาว 17 ตัว ไม่เกิน PaymentTransNo nvarchar(20)
const PAYMENT_RUNNING_DIGITS = 6;

// ลูกค้าเจ้าของรายการ และพนักงานที่บันทึก (จองแทน / ผู้ตรวจที่ออกค่าปรับ)
// TransID ใช้ร่วมสองตารางจึงไม่มี FK ให้ include — ค้นตาม TransType
async function partiesOf(
  db: Tx | PrismaService,
  payment: Pick<PaymentTransaction, 'purpose' | 'transId'>,
): Promise<{ customerId?: string; staffId?: string }> {
  if (payment.purpose === 'FINE') {
    const fine = await db.fine.findUnique({
      where: { fineNo: payment.transId },
      select: { createdBy: true, booking: { select: { bookingCusId: true } } },
    });
    return {
      customerId: fine?.booking?.bookingCusId,
      staffId: fine?.createdBy,
    };
  }
  const booking = await db.bookingHeader.findUnique({
    where: { bookingNo: payment.transId },
    select: { bookingCusId: true, createdBy: true },
  });
  return { customerId: booking?.bookingCusId, staffId: booking?.createdBy };
}

function notFound(): ApiException {
  return new ApiException(
    HttpStatus.NOT_FOUND,
    'RECORD_NOT_FOUND',
    'Payment not found',
  );
}

// เลขอ้างอิงจาก Gateway สำหรับเทียบยอดกับธนาคาร — ไม่เก็บข้อมูลผู้จ่าย (เลขบัตร ฯลฯ)
function gatewayDetail(callback: GatewayCallback): Record<string, string> {
  const detail: Record<string, string> = {};
  if (callback.partnerTxnUid) detail.partnerTxnUid = callback.partnerTxnUid;
  if (callback.txnNo) detail.txnNo = callback.txnNo;
  if (callback.errorCode) detail.errorCode = callback.errorCode;
  if (callback.amountCents !== null) {
    detail.amount = (callback.amountCents / 100).toFixed(2);
  }
  return detail;
}

// [เรา] ธุรกรรม QR และใบเสร็จ — รอ spec Payment Gateway
const CENTS = 100;
// ยอดเงินในข้อความแจ้งเตือน เช่น "1,250 บาท"
function bahtText(amount: Prisma.Decimal | number): string {
  return `${Number(amount).toLocaleString('th-TH')} บาท`;
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  // ข้อ 7 + Data Dictionary: Transaction Prefix Code + ปี-เดือน-เลขรัน เช่น YCS2026-12-000001 (เป็น reference1 ที่ส่งให้ DMP)
  // รันใน transaction ของผู้เรียก — แยก transaction ไม่ได้: ผู้เรียกถือล็อก DocumentRunnings อยู่แล้ว (ออกเลขใบจอง/ค่าปรับ)
  // จะรอกันเองจนหมดเวลา; ขอ QR ไม่สำเร็จ = ทั้งก้อน rollback เลขไม่ข้าม
  private newTransactionNo(
    tx: Tx,
    prefix: string,
    actor: string,
    now: Date,
  ): Promise<string> {
    return nextDocumentNo(tx, prefix, actor, now, PAYMENT_RUNNING_DIGITS);
  }

  // สร้างรายการรอชำระพร้อม QR ภายใน transaction ของผู้เรียก
  async createPending(
    tx: Tx,
    input: {
      purpose: PaymentPurpose;
      // เลขเอกสารที่ QR นี้ชำระ: BookingNo (BOOKING) หรือ FineNo (FINE)
      transId: string;
      amount: number;
      expiresAt: Date;
      actor: string;
    },
    now: Date,
  ): Promise<PaymentTransaction> {
    const { transactionPrefix } = await this.settings.current();
    const transactionNo = await this.newTransactionNo(
      tx,
      transactionPrefix,
      input.actor,
      now,
    );
    const qr = await this.gateway.createQr({
      transactionNo,
      amount: input.amount,
      expiresAt: input.expiresAt,
    });
    return tx.paymentTransaction.create({
      data: {
        transactionNo,
        purpose: input.purpose,
        transId: input.transId,
        amount: input.amount,
        expiresAt: input.expiresAt,
        qrPayload: qr.qrPayload,
        qrCreatedAt: now,
        gatewayRef: qr.gatewayRef,
        createdBy: input.actor,
        createdDate: now,
      },
    });
  }

  async getView(user: AuthUser, id: number): Promise<PaymentView> {
    return this.viewFor(user, id, 'PAYMENT_VIEW', 'PAYMENT_PAY');
  }

  private async viewFor(
    user: AuthUser,
    id: number,
    ...anyOf: Permission[]
  ): Promise<PaymentView> {
    const payment = await this.prisma.paymentTransaction.findUnique({
      where: { id: BigInt(id) },
    });
    if (!payment) throw notFound();
    // ไม่มีสิทธิ์ในรายการนี้ = ตอบ 404 เหมือนไม่มีรายการ ไม่บอกว่ามีอยู่จริง
    // ผู้ที่บันทึกค่าปรับได้เปิด QR ค่าปรับให้ลูกค้าหน้างานได้
    const { customerId, staffId } = await partiesOf(this.prisma, payment);
    const owner = { customerId, createdBy: staffId };
    const allowed =
      payment.purpose === 'FINE'
        ? canAccessRecord(user, owner, ...anyOf, 'FINE_CREATE')
        : canAccessRecord(user, owner, ...anyOf);
    if (!allowed) throw notFound();

    return {
      id: Number(payment.id),
      transactionNo: payment.transactionNo,
      // CHECK constraint ของตารางคุมค่าทั้งสองคอลัมน์ไว้แล้ว
      purpose: payment.purpose as PaymentPurpose,
      amount: Number(payment.amount),
      status: payment.status as PaymentStatus,
      // QR ใช้ได้เฉพาะตอนรอชำระ
      qrPayload: payment.status === 'PENDING' ? payment.qrPayload : null,
      expiresAt: payment.expiresAt.toISOString(),
      paidAt: payment.paidAt?.toISOString() ?? null,
      bookingId: payment.purpose === 'BOOKING' ? payment.transId : null,
      receiptNo: receiptOf(payment)?.receiptNo ?? null,
      mock: env.paymentGatewayMode === 'mock',
      manualConfirm:
        env.paymentGatewayMode !== 'mock' && env.paymentManualConfirm,
    };
  }

  // ใช้แทน webhook ของ Payment Gateway จนกว่าจะเชื่อมของจริง
  async mockPay(user: AuthUser, id: number): Promise<PaymentView> {
    const simulated = env.paymentGatewayMode === 'mock' && env.demoMode;
    if (!simulated && !env.paymentManualConfirm) throw notFound();
    await this.viewFor(user, id, 'PAYMENT_PAY');
    await this.settle(id);
    return this.getView(user, id);
  }

  // ผลการจ่ายจาก Gateway (CallbackQRPayment) — ผู้เรียกตรวจ token ใน URL แล้ว
  // ตอบสำเร็จเมื่อรับเรื่องแล้ว แม้จะไม่ได้บันทึกว่าจ่าย (เช่น จ่ายหลังหมดเวลา) เพื่อไม่ให้ Gateway ส่งซ้ำไม่จบ
  // กรณีที่มีเงินเข้าแต่ระบบไม่บันทึก ลงประวัติให้เจ้าหน้าที่ตามต่อ
  async receiveGatewayCallback(
    body: unknown,
    now: Date = new Date(),
  ): Promise<void> {
    const callback = readCallback(body);
    if (!callback) {
      this.logger.warn('Payment callback is missing required fields');
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Unreadable payment callback',
      );
    }
    const payment = await this.prisma.paymentTransaction.findUnique({
      where: { transactionNo: callback.reference1 },
      select: {
        id: true,
        amount: true,
        status: true,
        purpose: true,
        transId: true,
        transactionNo: true,
      },
    });
    const decision = decideCallback(
      callback,
      env.paymentCallbackPartnerId ?? '',
      payment && { amountCents: toCents(payment.amount.toFixed(2)) ?? -1 },
    );

    // ไม่รู้จักผู้ส่งหรือรายการ = ไม่ลงประวัติ (กันคนยิงมาเติมตาราง) บอกแค่ใน log
    if (decision === 'WRONG_PARTNER' || decision === 'UNKNOWN_PAYMENT') {
      this.logger.warn(`Payment callback refused: ${decision}`);
      throw notFound();
    }
    if (!payment) throw notFound();
    const record = (action: string, extra: Record<string, string> = {}) =>
      this.audit.record({
        actor: null,
        action,
        entity: 'PAYMENT',
        entityId: callback.reference1,
        detail: { ...gatewayDetail(callback), ...extra },
      });

    if (decision === 'NOT_PAID') {
      await record('PAYMENT_GATEWAY_FAILED');
      return;
    }
    if (decision === 'WRONG_AMOUNT') {
      // มีคนจ่ายแต่ยอดไม่ตรง — ไม่ยืนยันการจอง ให้เจ้าหน้าที่ตรวจ
      this.logger.error('Payment callback amount does not match');
      await record('PAYMENT_AMOUNT_MISMATCH', {
        expected: payment.amount.toFixed(2),
      });
      await this.notifyUnmatched(
        payment,
        callback.amountCents === null
          ? 'ยอดเงินไม่ตรง'
          : `ได้รับ ${bahtText(callback.amountCents / CENTS)} ไม่ตรงกับยอด`,
        now,
      );
      return;
    }
    if (payment.status === 'PAID') return; // แจ้งซ้ำ
    let settled: boolean;
    try {
      settled = await this.settle(Number(payment.id), now);
    } catch (error) {
      if (error instanceof ApiException && error.code === 'PAYMENT_EXPIRED') {
        // เงินเข้าแล้วแต่รายการหมดเวลา/ถูกยกเลิก — ต้องคืนเงินหรือจัดการเอง (รอกติกาจาก SA)
        this.logger.error('Payment received after the payment expired');
        await record('PAYMENT_PAID_LATE');
        await this.notifyUnmatched(payment, 'เงินเข้าหลัง QR หมดเวลา', now);
        return;
      }
      throw error;
    }
    // แจ้งซ้ำพร้อมกันสองครั้ง: ครั้งที่ไม่ได้บันทึกการจ่ายไม่ต้องลงประวัติซ้ำ
    if (settled) await record('PAYMENT_RECEIVED');
  }

  // เงินเข้าแต่ระบบรับไม่ได้ → แจ้งฝ่ายบริการลูกค้า (กลุ่มที่ตั้งใน NotificationSettingRole หรือกลุ่มของฝ่ายนี้)
  // ให้คืนเงินหรือจัดการเอง — callback ซ้ำของรายการเดิมแจ้งครั้งเดียว; แจ้งไม่ได้ไม่ทำให้ callback ล้ม (มีประวัติแล้ว)
  private async notifyUnmatched(
    payment: {
      amount: Prisma.Decimal;
      purpose: string;
      transId: string;
      transactionNo: string;
    },
    reason: string,
    now: Date,
  ): Promise<void> {
    try {
      const staff = await employeeRecipients(
        this.prisma,
        'PAYMENT_UNMATCHED',
        (role) => departmentOfRoles([role.roleName]) === 'CUSTOMER_SERVICE',
      );
      if (staff.length === 0) return;
      const fine =
        payment.purpose === 'FINE'
          ? await this.prisma.fine.findFirst({
              where: { fineNo: payment.transId },
              select: { id: true },
            })
          : null;
      const created = await createNotificationsOnce(
        this.prisma,
        staff.map((code) => ({
          recipientType: 'EMPLOYEE' as const,
          recipientCode: code,
          type: 'PAYMENT_UNMATCHED' as const,
          message: `${payment.transactionNo} · ${payment.transId} · ${bahtText(payment.amount)} · ${reason}`,
          transId: payment.transId,
          transDetailId: fine?.id ?? null,
        })),
        now,
      );
      if (created.length > 0) {
        this.events.notificationsCreated(created.map((row) => row.recipientCode));
      }
    } catch (error) {
      this.logger.error(`Unmatched payment not notified: ${(error as Error).message}`);
    }
  }

  // บันทึกว่าชำระสำเร็จ: ออกใบเสร็จ ปิดงวดที่ชำระ และยืนยันการจอง (ตั๋วของวันที่ชำระแล้วคิดจากงวดที่ชำระ)
  // เรียกซ้ำได้ — รายการที่ชำระไปแล้วจะไม่ถูกประมวลซ้ำ; คืน true เมื่อครั้งนี้เป็นครั้งที่บันทึกการจ่าย
  async settle(id: number, now: Date = new Date()): Promise<boolean> {
    // ผู้เกี่ยวข้องกับรายการที่เพิ่งชำระสำเร็จ (null = ไม่มีอะไรเปลี่ยน) — แจ้งหน้าเว็บหลัง transaction สำเร็จ
    let notify: string[] | null = null;
    let paidCustomer: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const target = await tx.paymentTransaction.findUnique({
        where: { id: BigInt(id) },
        select: { purpose: true, transId: true },
      });
      if (target?.purpose === 'BOOKING') await lockBooking(tx, target.transId);
      // อ่านหลังล็อก: งานตามเวลาอาจเพิ่งยกเลิกใบนี้ (QR เป็น EXPIRED แล้ว รับเงินไม่ได้)
      const payment = await tx.paymentTransaction.findUnique({
        where: { id: BigInt(id) },
        include: { details: { select: { payScheduleId: true } } },
      });
      if (!payment) throw notFound();
      if (payment.status === 'PAID') return;
      // QR ค่าจองที่ไม่มีงวดผูกอยู่แล้ว = ถูก QR ใหม่แทน (งวดเหล่านั้นอาจชำระด้วย QR อื่นไปแล้ว) ห้ามรับเงินซ้ำ
      const superseded =
        payment.purpose === 'BOOKING' && payment.details.length === 0;
      if (
        payment.status !== 'PENDING' ||
        payment.expiresAt <= now ||
        superseded
      ) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'PAYMENT_EXPIRED',
          'This payment has expired',
        );
      }

      // เงื่อนไข status ใน where กันสองคำขอพร้อมกันประมวลรายการเดียวกันซ้ำ
      const updated = await tx.paymentTransaction.updateMany({
        where: { id: payment.id, status: 'PENDING' },
        data: { status: 'PAID', paidAt: now },
      });
      if (updated.count === 0) return;
      const parties = await partiesOf(tx, payment);
      notify = [parties.customerId, parties.staffId].filter(
        (code): code is string => typeof code === 'string',
      );

      // ใบเสร็จไม่ต้องบันทึกแยก: สร้างจากรายการที่ชำระแล้วตอนแสดง (domain/receipt.ts)
      // ค่าปรับ: สถานะชำระอยู่ที่ Fine.PaymentStatus (W → P)
      if (payment.purpose === 'FINE') {
        await tx.fine.updateMany({
          where: { fineNo: payment.transId },
          data: { paymentStatus: 'P', updatedDate: now },
        });
        return;
      }
      const bookingNo = payment.transId;

      // เก็บประวัติใบจองก่อนเปลี่ยนสถานะงวด/ใบจองเป็นชำระแล้ว
      await snapshotBooking(tx, bookingNo);
      await tx.paymentSchedule.updateMany({
        where: {
          payScheduleId: {
            in: payment.details.map((item) => item.payScheduleId),
          },
        },
        data: {
          paymentStatus: PAY_PAID,
          paidAt: now,
          updatedBy: parties.customerId,
          updatedDate: now,
        },
      });
      // งวดแรกชำระแล้ว = การจองยืนยัน (PaymentStatus ของใบจอง W → P)
      await tx.bookingHeader.updateMany({
        where: {
          bookingNo,
          bookingStatus: BOOKING_ACTIVE,
          paymentStatus: PAY_WAITING,
        },
        data: { paymentStatus: PAY_PAID, paidAt: now, updatedDate: now },
      });
      // แจ้งลูกค้าว่าได้ตั๋วแล้ว: ผลจาก Gateway อาจมาช้า ลูกค้าปิดหน้า QR ไปแล้ว
      if (parties.customerId) {
        await createNotification(
          tx,
          {
            recipientType: 'CUSTOMER',
            recipientCode: parties.customerId,
            type: 'PAYMENT_RECEIVED',
            message: `${bookingNo} · ${bahtText(payment.amount)}`,
            transId: bookingNo,
          },
          now,
        );
        paidCustomer = parties.customerId;
      }
    });
    if (!notify) return false;
    this.events.paymentSettled(id, notify);
    this.events.slotsChanged();
    if (paidCustomer) this.events.notificationsCreated([paidCustomer]);
    return true;
  }
}
