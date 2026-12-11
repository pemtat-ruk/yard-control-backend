import { HttpStatus, Injectable } from '@nestjs/common';
import type { PaymentTransaction, Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { nextDocumentNo } from '../../common/document-no.js';
import {
  addDays,
  bangkokInstant,
  fromDbDate,
} from '../../common/service-date.js';
import { loadOtherVehicles } from '../inspection/other-vehicle.js';
import { SlotStatusTransService } from '../inspection/slot-status-trans.service.js';
import { createNotification } from '../notification/notification-log.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  dbSlotLabel,
  parseSlotLabel,
  SLOT_WITH_LOT,
} from '../yard/domain/slot-label.js';
import { lockSlot } from '../yard/yard-store.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import {
  hasPermission,
  type Permission,
  type UserType,
} from '../auth/domain/permissions.js';
import { canAccessRecord } from '../auth/domain/record-access.js';
import { PaymentService } from '../payment/payment.service.js';
import { RoundsService } from '../rounds/rounds.service.js';
import {
  SettingsService,
  OVERTIME_FINE_CATEGORY,
} from '../settings/settings.service.js';
import { EventsService } from '../events/events.service.js';
import { BOOKING_INCLUDE, shapeOf } from '../booking/booking-record.js';
import { usageWindow } from '../booking/domain/rounds.js';
import { OPEN_FINE } from './blocking-fine.js';
import {
  overtimeFine,
  overtimeMinutesAt,
  slotsFine,
  type SlotsFine,
} from './domain/fine-amount.js';
import type {
  CreateFineDto,
  FineFilterQueryDto,
  FineTargetDto,
  ListFinesQueryDto,
} from './dto/create-fine.dto.js';
import { type VatBreakdown } from '../payment/domain/vat.js';
import { receiptOf } from '../payment/domain/receipt.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const FINE_PAID = 'P';

// จำนวนและยอดรวมของค่าปรับที่ตรงตัวกรอง (ทั้งระบบ ไม่ตัดหน้า)
export type FineCounts = {
  total: number;
  unpaid: number;
  paid: number;
  unpaidAmount: number;
  paidAmount: number;
};

// สถานะชำระอยู่ที่ Fine.PaymentStatus (W รอชำระ / P ชำระแล้ว) ตาม DDL ของ SA
const PAID_WHERE: Prisma.FineWhereInput = { paymentStatus: FINE_PAID };
const UNPAID_WHERE = OPEN_FINE;
// cusType ของลูกค้าเสื้อเขียว — อื่นๆ (รวมว่าง) = ผู้ซื้อ ตรงกับ userTypeOf
const LABOR_CUS_TYPE = 'Labor';

// คำค้นที่เป็นช่อง: "อาคารจอด 4 · 12" = ช่อง 12 ของลานนั้น, ชื่อลาน = ทั้งลาน, "12" = ช่องที่มีเลขนี้ทุกลาน
function slotKeywordWhere(keyword: string): Prisma.FineWhereInput[] {
  const parsed = parseSlotLabel(keyword);
  if (parsed) {
    return [
      {
        detail: {
          slot: {
            slot: { contains: parsed.code },
            parking: { parkingName: { equals: parsed.lot } },
          },
        },
      },
    ];
  }
  return [
    { detail: { slot: { slot: { contains: keyword } } } },
    { detail: { slot: { parking: { parkingName: { contains: keyword } } } } },
  ];
}

// ใครเห็นอะไร + คำค้น + ประเภทลูกค้า + ช่วงวันที่บันทึก (วันตามเวลาไทย) — ใช้ร่วมกันทั้งรายการและจำนวน
function fineFilterWhere(
  user: AuthUser,
  query: FineFilterQueryDto,
): Prisma.FineWhereInput {
  const keyword = query.q?.trim();
  const labor = { cusType: LABOR_CUS_TYPE };
  return {
    AND: [
      // ลูกค้าของค่าปรับ = ผู้จองของใบจอง (Fine ของ SA ไม่มี CusId)
      user.type === 'EMPLOYEE' ? {} : { booking: { bookingCusId: user.id } },
      keyword
        ? {
            OR: [
              { fineNo: { contains: keyword } },
              { bookingNo: { contains: keyword } },
              ...slotKeywordWhere(keyword),
              { booking: { customer: { firstName: { contains: keyword } } } },
              { booking: { customer: { lastName: { contains: keyword } } } },
            ],
          }
        : {},
      query.customerType === 'GREEN_SHIRT'
        ? { booking: { customer: labor } }
        : {},
      query.customerType === 'BUYER'
        ? {
            booking: {
              customer: { OR: [{ cusType: null }, { NOT: labor }] },
            },
          }
        : {},
      query.from ? { createdDate: { gte: bangkokInstant(query.from) } } : {},
      query.to
        ? { createdDate: { lt: bangkokInstant(addDays(query.to, 1)) } }
        : {},
    ],
  };
}
// ค่าปรับทีละหน้า (โหลดต่อด้วย before)
const LIST_LIMIT = 50;
const EXPORT_LIMIT = 1000;

// เมนูของ SA ที่ดูค่าปรับได้: รายการจอง/ค่าปรับ และบันทึกค่าปรับ
const VIEW_PERMISSIONS: Permission[] = ['BOOKING_VIEW', 'FINE_VIEW'];
// เมนูรายการรอชำระเงินของ SA รวมค่าปรับที่ยังไม่ชำระ
const PENDING_PERMISSIONS: Permission[] = ['PAYMENT_VIEW', 'PAYMENT_PAY'];

export type FineExport = { items: FineView[]; truncated: boolean };

const FINE_INCLUDE = {
  detail: { select: { slot: { select: SLOT_WITH_LOT } } },
  booking: { select: { bookingCusId: true } },
} satisfies Prisma.FineInclude;
type FineRecord = Prisma.FineGetPayload<{ include: typeof FINE_INCLUDE }>;

type FinePayment = Pick<
  PaymentTransaction,
  'id' | 'status' | 'transactionNo' | 'paidAt' | 'amount' | 'expiresAt'
>;

// QR ล่าสุดของค่าปรับแต่ละใบ (ขอใหม่ได้เมื่อหมดอายุ) — ชำระแล้วคือใบที่มีใบเสร็จ
// PaymentTransaction ผูกค่าปรับด้วย TransType FINE + TransID = FineNo (ไม่มี FK) จึงค้นแยก
async function latestPayments(
  db: PrismaService | Prisma.TransactionClient,
  fineNos: string[],
): Promise<Map<string, FinePayment>> {
  const payments = await db.paymentTransaction.findMany({
    where: { purpose: 'FINE', transId: { in: fineNos } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      transId: true,
      status: true,
      transactionNo: true,
      paidAt: true,
      amount: true,
      expiresAt: true,
    },
  });
  // เรียงจากเก่าไปใหม่ ใบหลังทับใบก่อน = เหลือใบล่าสุดของแต่ละค่าปรับ
  return new Map(payments.map((payment) => [payment.transId, payment]));
}

type CustomerInfo = { name: string; type: UserType };

const MINUTES_PER_HOUR = 60;

// เหตุผลที่บันทึกในค่าปรับ (ลูกค้าเห็นในรายการค่าปรับ)
function overtimeReason(fine: SlotsFine, note?: string): string {
  const hours = Math.floor(fine.overtimeMinutes / MINUTES_PER_HOUR);
  const minutes = fine.overtimeMinutes % MINUTES_PER_HOUR;
  // ไม่แสดงส่วนที่เป็นศูนย์ ("0 ชม. 0 นาที")
  const parts = [
    hours > 0 ? `${hours} ชม.` : '',
    minutes > 0 ? `${minutes} นาที` : '',
  ].filter(Boolean);
  const duration = parts.length > 0 ? parts.join(' ') : 'ไม่ถึง 1 นาที';
  const slots = fine.slots > 1 ? ` × ${fine.slots} ช่อง` : '';
  const reason = `จอดเกินเวลา ${duration} (${fine.rounds} รอบ × ${fine.ratePerRound} บาท${slots})`;
  return note?.trim() ? `${reason} — ${note.trim()}` : reason;
}

export type FineView = {
  id: number;
  fineNo: string;
  customerName: string | null;
  // ช่องที่ถูกปรับ — 1 ใบต่อ 1 ช่อง (คงเป็นรายการไว้ ให้หน้าเว็บใช้แบบเดิม)
  slotCodes: string[];
  bookingNo: string | null;
  reason: string;
  amount: number;
  createdAt: string;
  paymentId: number | null;
  paid: boolean;
  // ใบนี้ปิดสิทธิ์จองอยู่ (ยังไม่ชำระ และยังไม่ได้รับอนุมัติให้จองได้)
  blocksBooking: boolean;
  // ใบเสร็จค่าปรับ (Screen Design 6.12): มีเมื่อชำระแล้ว
  receipt: {
    receiptNo: string;
    issuedAt: string;
    transactionNo: string;
    vat: VatBreakdown;
  } | null;
  // ส่งเท่าที่ใบเสร็จใช้ ไม่ส่งเบอร์โทร/บัตรแรงงาน (PDPA: เก็บและเปิดเผยเท่าที่จำเป็น)
  customerType: UserType | null;
};

function toFineView(
  fine: FineRecord,
  customers: Map<string, CustomerInfo>,
  payment: FinePayment | undefined,
): FineView {
  const cusId = fine.booking?.bookingCusId;
  const customer = cusId ? customers.get(cusId) : undefined;
  const receipt = payment ? receiptOf(payment) : null;
  return {
    id: Number(fine.id),
    fineNo: fine.fineNo,
    customerName: customer?.name ?? null,
    slotCodes: [dbSlotLabel(fine.detail.slot)],
    bookingNo: fine.bookingNo,
    reason: fine.description ?? '',
    amount: Number(fine.amount),
    createdAt: fine.createdDate.toISOString(),
    paymentId: payment ? Number(payment.id) : null,
    paid: fine.paymentStatus === FINE_PAID,
    blocksBooking:
      fine.isActive &&
      !['P', 'C'].includes(fine.paymentStatus) &&
      fine.approvedDate === null,
    receipt:
      receipt && payment
        ? {
            receiptNo: receipt.receiptNo,
            issuedAt: receipt.issuedAt.toISOString(),
            transactionNo: payment.transactionNo,
            vat: receipt.vat,
          }
        : null,
    customerType: customer?.type ?? null,
  };
}

function notFound(): ApiException {
  return new ApiException(
    HttpStatus.NOT_FOUND,
    'RECORD_NOT_FOUND',
    'Fine not found',
  );
}

function canAccessFine(
  user: AuthUser,
  fine: { createdBy: string; booking: { bookingCusId: string } | null },
  ...anyOf: Permission[]
): boolean {
  const owner = {
    customerId: fine.booking?.bookingCusId,
    createdBy: fine.createdBy,
  };
  return canAccessRecord(user, owner, ...anyOf);
}

// รายการรวม: ลูกค้าถูกกรองเป็นของตนเองอยู่แล้ว พนักงานต้องมีสิทธิ์ดูค่าปรับ
function assertCanList(user: AuthUser, ...also: Permission[]): void {
  if (user.type !== 'EMPLOYEE') return;
  if (hasPermission(user, ...VIEW_PERMISSIONS, ...also)) return;
  throw new ApiException(
    HttpStatus.FORBIDDEN,
    'PERMISSION_DENIED',
    'You do not have permission for this action',
  );
}

// ค่าปรับ (Fine ตาม Data Dictionary) — 1 ใบต่อ 1 ช่อง ผูกกับรายการจองของรอบที่จบก่อนจอดเกิน
@Injectable()
export class FineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly rounds: RoundsService,
    private readonly events: EventsService,
    private readonly slotStatus: SlotStatusTransService,
  ) {}

  private async customersOf(
    fines: { booking: { bookingCusId: string } | null }[],
  ): Promise<Map<string, CustomerInfo>> {
    const codes = [
      ...new Set(
        fines.flatMap((fine) =>
          fine.booking ? [fine.booking.bookingCusId] : [],
        ),
      ),
    ];
    const rows = await this.prisma.cRMCustomer.findMany({
      where: { cusId: { in: codes } },
      select: { cusId: true, firstName: true, lastName: true, cusType: true },
    });
    return new Map(
      rows.map((row) => [
        row.cusId,
        { name: customerName(row), type: userTypeOf(row.cusType) },
      ]),
    );
  }

  // ยอดค่าปรับ ณ ตอนนี้ ให้ผู้ตรวจสอบเห็นก่อนยืนยัน (คำนวณซ้ำตอนบันทึกจริง)
  async quote(dto: FineTargetDto, now: Date = new Date()): Promise<SlotsFine> {
    const { booking, detail, fine } = await this.calculate(dto, now);
    await this.assertStillParked(this.prisma, booking.bookingNo, detail);
    return fine;
  }

  // ปรับได้เฉพาะเมื่อรถของผู้จองยังอยู่: บันทึกว่าออกแล้ว หรือมีรถคันอื่นจอดแทน = ไม่ใช่ความผิดของผู้จองคนนี้
  // (ถ้ายอมให้ปรับ ผลตรวจ "รถออกแล้ว" จะถูกเขียนทับ และช่องที่มีรถคันอื่นจะเปิดให้จองทันที)
  private async assertStillParked(
    client: PrismaService | Prisma.TransactionClient,
    bookingNo: string,
    detail: { parkingSlotId: bigint; usageDate: Date },
  ): Promise<void> {
    const slotId = Number(detail.parkingSlotId);
    const vacated = await this.slotStatus.vacatedResult(client, {
      bookingNo,
      slotId,
      serviceDate: fromDbDate(detail.usageDate),
    });
    const otherVehicles = await loadOtherVehicles(client, [slotId]);
    if (vacated || otherVehicles.size > 0) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'FINE_VEHICLE_LEFT',
        'The booked vehicle has left this slot',
      );
    }
  }

  private async calculate(dto: FineTargetDto, now: Date) {
    const booking = await this.prisma.bookingHeader.findUnique({
      where: { bookingNo: dto.bookingId },
      include: BOOKING_INCLUDE,
    });
    const slotDetails = (booking?.details ?? []).filter(
      (detail) => Number(detail.parkingSlotId) === dto.slotId,
    );
    if (!booking || slotDetails.length === 0) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FINE_BOOKING_INVALID',
        'Booking not found, or it does not use this slot',
      );
    }
    const scheduleFor = await this.rounds.resolver();
    const shape = shapeOf(booking, scheduleFor);
    const schedule = scheduleFor(shape.dates[0]);
    const windows = shape.dates.map((date) =>
      usageWindow(date, shape.startRound, shape.roundCount, scheduleFor(date)),
    );
    const minutes = overtimeMinutesAt(windows, now);
    if (minutes === null) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FINE_NOT_OVERTIME',
        'This slot is not past its booked time',
      );
    }
    // ช่วงใช้งานที่จบล่าสุดก่อนตอนนี้ (ช่วงที่ทำให้จอดเกิน) → รายการจองของช่องนี้ในรอบสุดท้ายของวันนั้น
    const endedIndex = windows.reduce(
      (best, window, index) =>
        window.endsAt <= now &&
        (best < 0 || window.endsAt > windows[best].endsAt)
          ? index
          : best,
      -1,
    );
    const endedDate = shape.dates[endedIndex];
    const detail = slotDetails
      .filter((item) => fromDbDate(item.usageDate) === endedDate)
      .sort((a, b) => b.round.roundSequence - a.round.roundSequence)[0];
    if (!detail) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FINE_BOOKING_INVALID',
        'This slot was not booked on the day that ended',
      );
    }
    const rate = await this.currentRate();
    return {
      booking,
      detail,
      endsAt: windows[endedIndex].endsAt,
      fineRateId: rate.fineRateId,
      fine: slotsFine(
        overtimeFine({
          overtimeMinutes: minutes,
          ratePerRound: Number(rate.fineAmount),
          roundHours: schedule.roundHours,
        }),
        1,
      ),
    };
  }

  // อัตราค่าปรับจอดเกินเวลาที่ใช้อยู่ (แถวล่าสุดที่เปิดใช้ของ OVERTIME) — ไม่มี = ตั้งค่าระบบไม่ครบ
  private async currentRate() {
    const rate = await this.prisma.fineRate.findFirst({
      where: { fineCategory: OVERTIME_FINE_CATEGORY, isActive: true },
      orderBy: { fineRateId: 'desc' },
    });
    if (!rate || rate.fineAmount === null) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FINE_RATE_MISSING',
        'No overtime fine rate is set',
      );
    }
    return rate;
  }

  async create(
    user: AuthUser,
    dto: CreateFineDto,
    now: Date = new Date(),
  ): Promise<{ fineId: number; paymentId: number; amount: number }> {
    const { finePaymentDays } = await this.settings.current();
    const {
      booking,
      detail,
      endsAt,
      fineRateId,
      fine: calculated,
    } = await this.calculate(dto, now);

    const { fineId, paymentId } = await this.prisma.$transaction(async (tx) => {
      // ล็อกช่องก่อนใบจอง: "รถออกแล้ว" ที่กดพร้อมกันต้องรอคิว แล้วผลหลังเห็นผลแรก
      await lockSlot(tx, dto.slotId);
      // ล็อกใบจองนี้: ผู้ตรวจสองคนกดบันทึกค่าปรับพร้อมกันจะเข้าทีละคำขอ คำขอหลังเห็นค่าปรับของคำขอแรก
      await tx.$queryRaw`SELECT BookingNo FROM BookingHeader WITH (UPDLOCK, ROWLOCK) WHERE BookingNo = ${booking.bookingNo}`;
      // รายการจองหนึ่งแถว (ช่อง × วัน × รอบ) ถูกปรับได้ครั้งเดียว — การจองหลายวันที่เกินอีกวันเป็นอีกแถว ปรับใหม่ได้
      const fined = await tx.fine.findFirst({
        where: { bookingDetailId: detail.bookingDetailId },
        select: { detail: { select: { slot: { select: SLOT_WITH_LOT } } } },
      });
      if (fined) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'FINE_ALREADY_ISSUED',
          'This slot was already fined for this overtime',
          [dbSlotLabel(fined.detail.slot)],
        );
      }
      await this.assertStillParked(tx, booking.bookingNo, detail);
      const fine = await tx.fine.create({
        data: {
          // รูปแบบตาม Data Dictionary: F ปี ค.ศ.-เดือน-เลขรัน (F2026-11-0001) รันใหม่ทุกเดือน
          fineNo: await nextDocumentNo(tx, 'F', user.id, now),
          bookingNo: booking.bookingNo,
          // เจ้าของค่าปรับ = ผู้จองของช่องนี้ (ค่าปรับรถที่ไม่ได้จองจะใช้ช่องนี้แทนใบจอง)
          cusId: booking.bookingCusId,
          bookingDetailId: detail.bookingDetailId,
          fineRateId,
          endDateTime: endsAt,
          overtimeMinute: Math.floor(calculated.overtimeMinutes),
          description: overtimeReason(calculated, dto.note),
          amount: calculated.total,
          createdBy: user.id,
        },
      });
      const payment = await this.payments.createPending(
        tx,
        {
          purpose: 'FINE',
          transId: fine.fineNo,
          amount: calculated.total,
          actor: user.id,
          expiresAt: new Date(now.getTime() + finePaymentDays * MS_PER_DAY),
        },
        now,
      );
      // งานตรวจหน้างาน: ปิดงานด้วยผล "จอดเกินจริง" + ดำเนินการ "ปรับ" พร้อมเลขที่ค่าปรับ
      await this.slotStatus.recordResult(
        tx,
        {
          bookingNo: booking.bookingNo,
          slotId: Number(detail.parkingSlotId),
          serviceDate: fromDbDate(detail.usageDate),
        },
        'OVERTIME',
        'FINE',
        user.id,
        now,
        { fineNo: fine.fineNo },
      );
      // แจ้งลูกค้าในเว็บ: ค่าปรับค้างชำระทำให้จองใหม่ไม่ได้ ลูกค้าต้องรู้แม้ไม่ได้อยู่หน้างาน
      const slot = await tx.parkingSlot.findUniqueOrThrow({
        where: { parkingSlotId: detail.parkingSlotId },
        select: SLOT_WITH_LOT,
      });
      await createNotification(
        tx,
        {
          recipientType: 'CUSTOMER',
          recipientCode: booking.bookingCusId,
          type: 'FINE_ISSUED',
          message: `${fine.fineNo} · ${dbSlotLabel(slot)} · ${calculated.total.toLocaleString('th-TH')} บาท`,
          // เรื่อง = เลขค่าปรับ, รายการย่อย = Fine.ID (หน้าเว็บใช้เปิดค่าปรับใบนั้น)
          transId: fine.fineNo,
          transDetailId: fine.id,
        },
        now,
      );
      return { fineId: Number(fine.id), paymentId: Number(payment.id) };
    });
    this.events.notificationsCreated([booking.bookingCusId]);
    await this.audit.record({
      actor: user.id,
      action: 'FINE_CREATE',
      entity: 'fine',
      entityId: fineId,
      detail: {
        bookingNo: dto.bookingId,
        slotId: dto.slotId,
        amount: calculated.total,
        rounds: calculated.rounds,
      },
    });
    // หน้าตรวจสอบเปิด QR ให้ลูกค้าที่อยู่หน้างานสแกนได้ทันที
    return { fineId, paymentId, amount: calculated.total };
  }

  // ค่าปรับค้างชำระปิดสิทธิ์จอง จึงต้องจ่ายได้เสมอ: QR เดิมหมดอายุแล้วให้ออกรายการชำระใหม่
  // คืน id ของรายการชำระที่ใช้ได้ตอนนี้
  async renewPayment(
    user: AuthUser,
    id: number,
    now: Date = new Date(),
  ): Promise<{ paymentId: number }> {
    const fine = await this.prisma.fine.findUnique({
      where: { id },
      include: { booking: { select: { bookingCusId: true } } },
    });
    // ไม่ใช่เจ้าของ = ตอบเหมือนไม่มีรายการ ไม่บอกว่ามีอยู่จริง
    // ผู้ตรวจที่บันทึกค่าปรับได้ ออก QR ให้ลูกค้าที่อยู่หน้างานชำระได้ด้วย
    if (!fine || !canAccessFine(user, fine, 'PAYMENT_PAY', 'FINE_CREATE')) {
      throw notFound();
    }
    const current = (await latestPayments(this.prisma, [fine.fineNo])).get(
      fine.fineNo,
    );
    if (fine.paymentStatus === FINE_PAID) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'FINE_ALREADY_PAID',
        'This fine has already been paid',
      );
    }
    const { finePaymentDays } = await this.settings.current();
    if (current?.status === 'PENDING' && current.expiresAt > now) {
      return { paymentId: Number(current.id) };
    }

    return this.prisma.$transaction(async (tx) => {
      // QR เดิมที่ยังค้างของค่าปรับใบนี้หมดอายุไป แล้วออก QR ใหม่ผูกกับค่าปรับเดิม
      await tx.paymentTransaction.updateMany({
        where: { purpose: 'FINE', transId: fine.fineNo, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      const payment = await this.payments.createPending(
        tx,
        {
          purpose: 'FINE',
          transId: fine.fineNo,
          amount: Number(fine.amount),
          expiresAt: new Date(now.getTime() + finePaymentDays * MS_PER_DAY),
          actor: user.id,
        },
        now,
      );
      return { paymentId: Number(payment.id) };
    });
  }

  // ผู้ขอใช้บริการเห็นเฉพาะค่าปรับของตนเอง พนักงานที่มีสิทธิ์ดูเห็นทั้งหมด
  // (เมนูรายการรอชำระเห็นเฉพาะใบที่ยังไม่ชำระ)
  async list(user: AuthUser, query: ListFinesQueryDto): Promise<FineView[]> {
    assertCanList(user, ...(query.unpaid ? PENDING_PERMISSIONS : []));
    const fines = await this.prisma.fine.findMany({
      where: {
        AND: [
          fineFilterWhere(user, query),
          query.unpaid ? UNPAID_WHERE : {},
          !query.unpaid && query.paid ? PAID_WHERE : {},
          !query.unpaid && query.before ? { id: { lt: query.before } } : {},
        ],
      },
      include: FINE_INCLUDE,
      orderBy: { id: 'desc' },
      take: query.unpaid ? undefined : LIST_LIMIT,
    });
    return this.toViews(fines);
  }

  private async toViews(fines: FineRecord[]): Promise<FineView[]> {
    const [customers, payments] = await Promise.all([
      this.customersOf(fines),
      latestPayments(
        this.prisma,
        fines.map((fine) => fine.fineNo),
      ),
    ]);
    return fines.map((fine) =>
      toFineView(fine, customers, payments.get(fine.fineNo)),
    );
  }

  // ส่งออกทุกใบที่ตรงตัวกรอง (ไม่ใช่แค่หน้าที่โหลดแล้ว)
  async export(user: AuthUser, query: FineFilterQueryDto): Promise<FineExport> {
    const fines = await this.prisma.fine.findMany({
      where: fineFilterWhere(user, query),
      include: FINE_INCLUDE,
      orderBy: { id: 'desc' },
      take: EXPORT_LIMIT + 1,
    });
    await this.audit.record({
      actor: user.id,
      action: 'FINE_EXPORT',
      entity: 'fine',
      detail: { count: Math.min(fines.length, EXPORT_LIMIT) },
    });
    return {
      items: await this.toViews(fines.slice(0, EXPORT_LIMIT)),
      truncated: fines.length > EXPORT_LIMIT,
    };
  }

  // จำนวนค่าปรับทั้งหมดที่ตรงตัวกรอง แยกชำระแล้ว/ค้างชำระ (ไม่ตัดหน้า) — ตัวเลขบนชิปของหน้ารายการ
  async count(user: AuthUser, query: FineFilterQueryDto): Promise<FineCounts> {
    assertCanList(user, ...PENDING_PERMISSIONS);
    const where = fineFilterWhere(user, query);
    const [all, paid, unpaid] = await Promise.all([
      this.prisma.fine.aggregate({
        where,
        _count: { _all: true },
        _sum: { amount: true },
      }),
      this.prisma.fine.aggregate({
        where: { AND: [where, PAID_WHERE] },
        _count: { _all: true },
        _sum: { amount: true },
      }),
      this.prisma.fine.aggregate({
        where: { AND: [where, UNPAID_WHERE] },
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);
    return {
      total: all._count._all,
      paid: paid._count._all,
      unpaid: unpaid._count._all,
      paidAmount: Number(paid._sum.amount ?? 0),
      unpaidAmount: Number(unpaid._sum.amount ?? 0),
    };
  }

  // ใบเดียว (หน้าใบเสร็จค่าปรับ) — ผู้ขอใช้บริการเปิดได้เฉพาะของตนเอง ของคนอื่น = ไม่พบ
  async get(user: AuthUser, id: number): Promise<FineView> {
    const fine = await this.prisma.fine.findUnique({
      where: { id },
      include: FINE_INCLUDE,
    });
    const allowed =
      fine &&
      canAccessFine(user, fine, ...VIEW_PERMISSIONS, ...PENDING_PERMISSIONS);
    if (!allowed) throw notFound();
    const payments = await latestPayments(this.prisma, [fine.fineNo]);
    return toFineView(
      fine,
      await this.customersOf([fine]),
      payments.get(fine.fineNo),
    );
  }
}
