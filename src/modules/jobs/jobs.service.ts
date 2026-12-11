import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  addDays,
  fromDbDate,
  toDbDate,
  todayInBangkok,
} from '../../common/service-date.js';
import {
  recordSystemLog,
  type SystemLogEntry,
} from '../../common/system-error-log.js';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { continuesInNextRound } from '../booking/booking-continuation.js';
import { snapshotBooking } from '../booking/booking-history.js';
import { lockBooking } from '../booking/booking-lock.js';
import {
  BOOKING_ACTIVE,
  BOOKING_CANCELLED,
  CHANNEL_IMPORT,
  CONFIRMED_BOOKING,
  isConfirmed,
  PAY_CANCELLED,
  PAY_OVERDUE,
  PAY_WAITING,
  PAYMENT_TYPE_CODE,
} from '../booking/domain/booking-status.js';
import { roundsPerDay, usageWindow } from '../booking/domain/rounds.js';
import { earliestDue, fromDueColumns } from '../payment/domain/due.js';
import { RoundsService } from '../rounds/rounds.service.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  createNotification,
  createNotificationsOnce,
  type NotificationDraft,
} from '../notification/notification-log.js';
import { EventsService } from '../events/events.service.js';
import { employeeRecipients } from '../notification/recipients.js';
import {
  InspectionCreateError,
  SlotStatusTransService,
} from '../inspection/slot-status-trans.service.js';
import { sortedLabels } from '../yard/domain/slot-label.js';
import {
  loadActiveSlots,
  loadBookingUsages,
  type BookingUsage,
  type SlotRow,
} from '../yard/yard-store.js';
import { FailureThrottle } from './job-failures.js';
import { crossedRoundBoundary } from './round-boundary.js';

type UsageAlert = {
  booking: BookingUsage;
  date: string;
  kind: 'EXPIRING' | 'OVERTIME';
};

const JOB_INTERVAL_MS = 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
// ย้อนดูการจองที่หมดเวลาไม่นาน เพื่อแจ้งผู้ตรวจสอบแม้งานรอบก่อนจะพลาดไป
const OVERTIME_NOTIFY_WINDOW_MINUTES = 30;
// Workflow ข้อ 5.1: เตือนเมื่อเหลือไม่เกิน 30 นาทีก่อนครบกำหนดชำระรายวัน
const PAYMENT_DUE_NOTIFY_MINUTES = 30;
// ข้อความที่ SA กำหนดให้บันทึกใน PaymentSchedule.Remark เมื่อระบบยกเลิกเพราะเกินกำหนดชำระ
const OVERDUE_REMARK = 'เกินกำหนดชำระ';
const UNPAID_REMARK = 'ไม่ชำระภายในเวลาที่กำหนด';

// การจองที่ยังไม่เคยชำระและยังถือช่องอยู่ (ไม่รวมรายการนำเข้า ซึ่งยืนยันแล้วและใช้กำหนดชำระรายวัน)
const HELD_BOOKING = {
  bookingStatus: BOOKING_ACTIVE,
  paymentStatus: PAY_WAITING,
  bookingChannel: { not: CHANNEL_IMPORT },
};
const DAILY_BOOKING = {
  ...CONFIRMED_BOOKING,
  paymentType: PAYMENT_TYPE_CODE.DAILY,
};

type JobFailure = Omit<SystemLogEntry, 'createdBy'>;

// รหัสตามตัวอย่าง SystemErrorLog ของ SA
function slotStatusFailure(error: unknown, detailIds: bigint[]): JobFailure {
  const reference = {
    referenceType: 'BOOKING_DETAIL',
    referenceId: detailIds.join(',').slice(0, REFERENCE_MAX),
  };
  return error instanceof InspectionCreateError
    ? {
        level: 'ERROR',
        module: 'INSPECTION',
        functionName: 'CreateParkingInspection',
        code: 'INSPECTION_CREATE_FAILED',
        message: 'ไม่สามารถสร้างรายการตรวจสอบช่องจอดได้',
        ...reference,
      }
    : {
        level: 'CRITICAL',
        module: 'PARKING',
        functionName: 'CheckParkingOvertime',
        code: 'SLOT_STATUS_UPDATE_FAILED',
        message: 'ไม่สามารถเปลี่ยนสถานะช่องจอดได้',
        ...reference,
      };
}
// SystemErrorLog.ReferenceID nvarchar(300)
const REFERENCE_MAX = 300;

// งานที่ระบบทำเองตามเวลา (ข้อ 4, 6.1) — ทุกงานรันซ้ำได้โดยผลไม่เพี้ยน
// รันใน process เดียวกับ API ทุกนาที; เมื่อมีหลาย instance ให้ตั้ง RUN_JOBS=true ไว้ตัวเดียว
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly failures = new FailureThrottle();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly rounds: RoundsService,
    private readonly events: EventsService,
    private readonly slotStatus: SlotStatusTransService,
  ) {}

  onModuleInit(): void {
    if (!env.runJobs || env.nodeEnv === 'test') return;
    this.timer = setInterval(() => void this.runAll(), JOB_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async runAll(now: Date = new Date()): Promise<void> {
    // รอบก่อนยังไม่จบ = ข้ามรอบนี้ ไม่รันซ้อนกัน
    if (this.running) return;
    this.running = true;
    try {
      const result = {
        // แต่ละงานแยกกัน: งานหนึ่งผิดพลาด งานที่เหลือยังทำต่อ
        expiredPayments: await this.step('ExpirePayments', now, () =>
          this.expirePayments(now),
        ),
        releasedHolds: await this.step('CancelUnpaidHolds', now, () =>
          this.cancelUnpaidHolds(now),
        ),
        cancelledDaily: await this.step('CancelOverdueDaily', now, () =>
          this.cancelOverdueDaily(now),
        ),
        notified: await this.step('NotifyUsage', now, () =>
          this.notifyUsage(now),
        ),
        slotStatus: await this.step('CheckParkingOvertime', now, () =>
          this.trackSlotStatus(now),
        ),
        paymentReminders: await this.step('NotifyPaymentDue', now, () =>
          this.notifyPaymentDue(now),
        ),
      };
      if (Object.values(result).some((count) => count > 0)) {
        this.logger.log(result, 'Scheduled jobs made changes');
      }
      // ช่องถูกปล่อย/ยกเลิก หรือขึ้นรอบใหม่ (สถานะเปลี่ยนตามเวลา: เริ่มใช้, หมดเวลา) — ผังของทุกคนโหลดใหม่
      const released = result.releasedHolds + result.cancelledDaily > 0;
      if (released || (await this.roundChanged(now)))
        this.events.slotsChanged();
    } catch (error) {
      this.logger.error(error, 'Scheduled jobs failed');
    } finally {
      this.running = false;
    }
  }

  private step(
    functionName: string,
    now: Date,
    run: () => Promise<number>,
  ): Promise<number> {
    return this.attempt(now, run, 0, () => ({
      level: 'CRITICAL',
      module: 'JOBS',
      functionName,
      code: 'JOB_FAILED',
      message: 'งานอัตโนมัติของระบบทำไม่สำเร็จ',
    }));
  }

  // ทำหนึ่งงานหรือหนึ่งรายการ: ผิดพลาด = บันทึกแล้วคืนค่าสำรอง ให้รายการถัดไปทำต่อ (รอบหน้าลองใหม่เอง)
  private async attempt<T>(
    now: Date,
    run: () => Promise<T>,
    fallback: T,
    describeFailure: (error: unknown) => JobFailure,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const failure = describeFailure(error);
      this.logger.error(error, `${failure.functionName} failed`);
      const key = `${failure.functionName}:${failure.code}:${failure.referenceId ?? ''}`;
      if (this.failures.shouldRecord(key, now)) {
        await recordSystemLog(this.prisma, failure, now);
      }
      return fallback;
    }
  }

  private lastRunAt?: Date;

  private async roundChanged(now: Date): Promise<boolean> {
    const previous = this.lastRunAt;
    this.lastRunAt = now;
    if (!previous) return false;
    const scheduleFor = await this.rounds.resolver();
    return crossedRoundBoundary(
      previous,
      now,
      scheduleFor(todayInBangkok(now)),
    );
  }

  // QR หมดอายุ: ปิด QR อย่างเดียว ไม่ยกเลิกการจอง (ขอ QR ใหม่ได้จนถึงกำหนดชำระ)
  async expirePayments(now: Date): Promise<number> {
    const expired = await this.prisma.paymentTransaction.findMany({
      where: { status: 'PENDING', expiresAt: { lte: now } },
      select: { id: true, transactionNo: true, purpose: true, transId: true },
    });
    let done = 0;
    for (const payment of expired) {
      const expire = () =>
        this.prisma.$transaction(async (tx) => {
          const isBooking = payment.purpose === 'BOOKING';
          if (isBooking) await lockBooking(tx, payment.transId);
          const closed = await tx.paymentTransaction.updateMany({
            where: { id: payment.id, status: 'PENDING' },
            data: { status: 'EXPIRED' },
          });
          if (closed.count === 0) return;
          const booking = isBooking
            ? await tx.bookingHeader.findUnique({
                where: { bookingNo: payment.transId },
              })
            : null;
          // ยังไม่เคยชำระและยังถือช่องอยู่: เก็บงวดที่ผูกไว้ ให้รู้ว่าต้องขอ QR ใหม่ของวันไหน
          if (
            booking?.bookingStatus === BOOKING_ACTIVE &&
            !isConfirmed(booking)
          ) {
            return;
          }
          await tx.paymentTransactionDetail.deleteMany({
            where: {
              transactionNo: payment.transactionNo,
              schedule: { paymentStatus: PAY_WAITING },
            },
          });
        });
      const ok = await this.attempt(
        now,
        () => expire().then(() => true),
        false,
        () => ({
          level: 'ERROR',
          module: 'PAYMENT',
          functionName: 'ExpirePayments',
          code: 'PAYMENT_EXPIRE_FAILED',
          message: 'ไม่สามารถปิดรายการชำระเงินที่หมดอายุได้',
          referenceType: payment.purpose,
          referenceId: payment.transId,
        }),
      );
      if (ok) done += 1;
    }
    return done;
  }

  // การจองที่ยังไม่เคยชำระหมดเวลาถือช่อง: ยกเลิก (BookingStatus C, PaymentStatus C) และปล่อยช่อง
  async cancelUnpaidHolds(now: Date): Promise<number> {
    const cancelled = await this.cancelOverdue(
      HELD_BOOKING,
      { paymentStatus: PAY_CANCELLED, remark: UNPAID_REMARK },
      'CancelUnpaidHolds',
      now,
    );
    return cancelled.length;
  }

  // ข้อ 6.1: ไม่ชำระงวดใดงวดหนึ่งตามกำหนด (รายวันภายในเที่ยงคืนก่อนวันใช้งาน, รายการนำเข้า 1 วันภายใน 1 ชั่วโมง)
  // = ยกเลิกการจองทั้งหมด (BookingStatus C, PaymentStatus O, Remark "เกินกำหนดชำระ" ตาม Data Dictionary)
  async cancelOverdueDaily(now: Date): Promise<number> {
    const cancelled = await this.cancelOverdue(
      DAILY_BOOKING,
      { paymentStatus: PAY_OVERDUE, remark: OVERDUE_REMARK },
      'CancelOverdueDaily',
      now,
      (tx, booking, message) =>
        createNotification(
          tx,
          {
            recipientType: 'CUSTOMER',
            recipientCode: booking.bookingCusId,
            type: 'BOOKING_CANCELLED',
            message,
            transId: booking.bookingNo,
          },
          now,
        ),
    );
    this.events.notificationsCreated(cancelled);
    return cancelled.length;
  }

  // ยกเลิกการจองที่มีงวดเลยกำหนดชำระ — คืนรหัสลูกค้าของใบที่ยกเลิกจริง
  // ล็อกใบจองแล้วตรวจซ้ำ: ลูกค้าอาจเพิ่งชำระทันก่อนหมดเวลา
  private async cancelOverdue(
    where: Prisma.BookingHeaderWhereInput,
    result: { paymentStatus: string; remark: string },
    functionName: string,
    now: Date,
    notify?: (
      tx: Prisma.TransactionClient,
      booking: { bookingNo: string; bookingCusId: string },
      message: string,
    ) => Promise<void>,
  ): Promise<string[]> {
    const waiting = { where: { paymentStatus: PAY_WAITING } };
    const isOverdue = (schedules: { dueDate: Date; dueTime: Date }[]) => {
      const dueAt = earliestDue(
        schedules.map((item) => fromDueColumns(item.dueDate, item.dueTime)),
      );
      return dueAt !== null && dueAt <= now;
    };
    const candidates = await this.prisma.bookingHeader.findMany({
      where: {
        ...where,
        schedules: {
          some: {
            paymentStatus: PAY_WAITING,
            dueDate: { lte: toDbDate(todayInBangkok(now)) },
          },
        },
      },
      include: { schedules: waiting },
    });
    const overdue = candidates.filter((item) => isOverdue(item.schedules));
    const labels = await this.labelsOf(overdue.map((item) => item.bookingNo));
    const customers: string[] = [];
    for (const booking of overdue) {
      const { bookingNo } = booking;
      const cancel = () =>
        this.prisma.$transaction(async (tx) => {
          await lockBooking(tx, bookingNo);
          const current = await tx.bookingHeader.findFirst({
            where: { ...where, bookingNo },
            include: { schedules: waiting },
          });
          if (!current || !isOverdue(current.schedules)) return false;
          // เก็บประวัติก่อนยกเลิก
          await snapshotBooking(tx, bookingNo);
          await tx.bookingHeader.update({
            where: { bookingNo },
            data: {
              bookingStatus: BOOKING_CANCELLED,
              paymentStatus: result.paymentStatus,
              bookingRemark: result.remark,
              updatedDate: now,
            },
          });
          await tx.paymentSchedule.updateMany({
            where: { bookingNo, paymentStatus: PAY_WAITING },
            data: { ...result, updatedDate: now },
          });
          // QR ที่ยังเปิดอยู่จ่ายไม่ได้อีก และตัดงวดที่ยังไม่ชำระออกจาก QR
          const unpaid = {
            purpose: 'BOOKING',
            transId: bookingNo,
            status: { not: 'PAID' },
          };
          await tx.paymentTransactionDetail.deleteMany({
            where: { payment: unpaid },
          });
          await tx.paymentTransaction.updateMany({
            where: { ...unpaid, status: 'PENDING' },
            data: { status: 'EXPIRED' },
          });
          await notify?.(tx, booking, this.describe(bookingNo, labels));
          return true;
        });
      const cancelled = await this.attempt(now, cancel, false, () => ({
        level: 'ERROR',
        module: 'BOOKING',
        functionName,
        code: 'BOOKING_CANCEL_FAILED',
        message: 'ไม่สามารถยกเลิกการจองที่เกินกำหนดชำระได้',
        referenceType: 'BOOKING',
        referenceId: bookingNo,
      }));
      if (cancelled) customers.push(booking.bookingCusId);
    }
    return customers;
  }

  // ผู้รับแจ้งเตือนช่องหมดเวลา: กลุ่มที่ตั้งไว้ใน NotificationSettingRole — ยังไม่ได้ตั้ง = ทุกกลุ่มที่มีสิทธิ์ตรวจลาน
  private inspectorCodes(): Promise<string[]> {
    return employeeRecipients(this.prisma, 'PARKING_OVERTIME', (role) =>
      role.permissions.includes('SLOT_INSPECT'),
    );
  }

  // สถานะช่องตามการใช้งาน (ParkingSlotStatusTrans): เริ่มใช้ = OCCUPIED, ถึงเวลาแจ้งผู้ตรวจ = OVERTIME + งานตรวจ WAITING
  // ใช้เงื่อนไขเดียวกับการแจ้งผู้ตรวจ (ชำระแล้ว, หมดเวลาไม่นาน, ไม่มีรอบจองต่อเนื่อง) — รันซ้ำทุกนาทีได้ มีแล้วข้าม
  async trackSlotStatus(now: Date): Promise<number> {
    const today = todayInBangkok(now);
    const scheduleFor = await this.rounds.resolver();
    const usages = await loadBookingUsages(
      this.prisma,
      { from: addDays(today, -1), to: today },
      (date) => roundsPerDay(scheduleFor(date)),
      CONFIRMED_BOOKING,
    );
    let changed = 0;
    for (const usage of usages.filter((item) => item.paid)) {
      for (const date of usage.dates) {
        const { startsAt, endsAt } = usageWindow(
          date,
          usage.startRound,
          usage.roundCount,
          scheduleFor(date),
        );
        if (startsAt > now) continue;
        const minutesLeft = (endsAt.getTime() - now.getTime()) / MS_PER_MINUTE;
        const inUse = minutesLeft > 0;
        const justEnded =
          !inUse && minutesLeft > -OVERTIME_NOTIFY_WINDOW_MINUTES;
        if (!inUse && !justEnded) continue;
        const details = await this.slotStatus.lastDetails(
          this.prisma,
          usage.bookingNo,
          date,
          usage.slotIds,
        );
        if (inUse) {
          const used = [...details.values()];
          changed += await this.attempt(
            now,
            () => this.slotStatus.markOccupied(used, startsAt),
            0,
            (error) =>
              slotStatusFailure(
                error,
                used.map((detail) => detail.bookingDetailId),
              ),
          );
          continue;
        }
        const continues = await continuesInNextRound(this.prisma, {
          customerId: usage.customerId,
          slotIds: usage.slotIds,
          serviceDate: date,
          startRound: usage.startRound,
          roundCount: usage.roundCount,
          schedule: scheduleFor(date),
        });
        if (continues) continue;
        for (const detail of details.values()) {
          const marked = await this.attempt(
            now,
            () =>
              this.slotStatus.markOvertime(
                detail,
                { startedAt: startsAt, endedAt: endsAt },
                now,
              ),
            false,
            (error) => slotStatusFailure(error, [detail.bookingDetailId]),
          );
          if (marked) changed += 1;
        }
      }
    }
    return changed;
  }

  // ข้อ 4: แจ้งผู้ขอใช้บริการก่อนหมดเวลา และแจ้งผู้ตรวจสอบเมื่อหมดเวลา
  async notifyUsage(now: Date): Promise<number> {
    const today = todayInBangkok(now);
    const { notifyBeforeMinutes } = await this.settings.current();
    const scheduleFor = await this.rounds.resolver();
    const [bookings, inspectors, slots] = await Promise.all([
      loadBookingUsages(
        this.prisma,
        { from: addDays(today, -1), to: today },
        (date) => roundsPerDay(scheduleFor(date)),
        CONFIRMED_BOOKING,
      ),
      this.inspectorCodes(),
      loadActiveSlots(this.prisma),
    ]);
    const slotById = new Map(slots.map((slot) => [slot.id, slot]));

    const alerts = bookings.flatMap((booking): UsageAlert[] =>
      booking.dates.flatMap((date): UsageAlert[] => {
        const { endsAt } = usageWindow(
          date,
          booking.startRound,
          booking.roundCount,
          scheduleFor(date),
        );
        const minutesLeft = (endsAt.getTime() - now.getTime()) / MS_PER_MINUTE;
        if (minutesLeft > 0 && minutesLeft <= notifyBeforeMinutes) {
          return [{ booking, date, kind: 'EXPIRING' }];
        }
        if (minutesLeft <= 0 && minutesLeft > -OVERTIME_NOTIFY_WINDOW_MINUTES) {
          return [{ booking, date, kind: 'OVERTIME' }];
        }
        return [];
      }),
    );

    const detailIdOf = await this.detailIdsOf(alerts);
    const rows: NotificationDraft[] = [];
    for (const { booking, date, kind } of alerts) {
      // Workflow ข้อ 5: ช่องเดิมมีรอบจองต่อเนื่อง = ใช้งานต่อ ไม่เตือนผู้จองและไม่เรียกผู้ตรวจสอบ
      const continues = await continuesInNextRound(this.prisma, {
        customerId: booking.customerId,
        slotIds: booking.slotIds,
        serviceDate: date,
        startRound: booking.startRound,
        roundCount: booking.roundCount,
        schedule: scheduleFor(date),
      });
      if (continues) continue;
      const body = `${booking.bookingNo} · ${this.slotLabels(booking.slotIds, slotById).join(', ')}`;
      // วันที่ใช้ของการจองหนึ่งใบ = รายการย่อยของเรื่อง (กันแจ้งซ้ำวันเดียวกัน แต่แจ้งได้ทุกวันของการจองหลายวัน)
      const transDetailId =
        detailIdOf.get(`${booking.bookingNo}|${date}`) ?? null;
      if (kind === 'EXPIRING') {
        rows.push({
          recipientType: 'CUSTOMER',
          recipientCode: booking.customerId,
          type: 'PARKING_EXPIRING',
          message: body,
          transId: booking.bookingNo,
          transDetailId,
        });
      } else {
        rows.push(
          ...inspectors.map((code): NotificationDraft => ({
            recipientType: 'EMPLOYEE',
            recipientCode: code,
            type: 'PARKING_OVERTIME',
            message: body,
            transId: booking.bookingNo,
            transDetailId,
          })),
        );
      }
    }
    return this.notifyOnce(rows, now);
  }

  // BookingDetailID แรกของแต่ละ (เลขที่การจอง, วันที่ใช้)
  private async detailIdsOf(
    alerts: UsageAlert[],
  ): Promise<Map<string, bigint>> {
    if (alerts.length === 0) return new Map();
    const details = await this.prisma.bookingDetail.findMany({
      where: {
        bookingNo: {
          in: [...new Set(alerts.map((alert) => alert.booking.bookingNo))],
        },
        usageDate: {
          in: [...new Set(alerts.map((alert) => alert.date))].map(toDbDate),
        },
      },
      select: { bookingDetailId: true, bookingNo: true, usageDate: true },
      orderBy: { bookingDetailId: 'asc' },
    });
    const ids = new Map<string, bigint>();
    for (const detail of details) {
      const key = `${detail.bookingNo}|${fromDbDate(detail.usageDate)}`;
      if (!ids.has(key)) ids.set(key, detail.bookingDetailId);
    }
    return ids;
  }

  // งานตามเวลารันทุกนาที: บันทึกเฉพาะที่ยังไม่เคยส่ง แล้วบอกหน้าเว็บของผู้รับให้โหลดกระดิ่งใหม่
  private async notifyOnce(
    rows: NotificationDraft[],
    now: Date,
  ): Promise<number> {
    const fresh = await createNotificationsOnce(this.prisma, rows, now);
    if (fresh.length > 0) {
      this.events.notificationsCreated(fresh.map((row) => row.recipientCode));
    }
    return fresh.length;
  }

  // Workflow ข้อ 5.1: เตือนผู้จองแบบวันต่อวันเมื่อใกล้ครบกำหนดชำระของวันถัดไป
  async notifyPaymentDue(now: Date): Promise<number> {
    const soon = new Date(
      now.getTime() + PAYMENT_DUE_NOTIFY_MINUTES * MS_PER_MINUTE,
    );
    const today = todayInBangkok(now);
    const candidates = await this.prisma.paymentSchedule.findMany({
      where: {
        paymentStatus: PAY_WAITING,
        dueDate: { gte: toDbDate(today), lte: toDbDate(addDays(today, 1)) },
        booking: DAILY_BOOKING,
      },
      include: {
        booking: { select: { bookingCusId: true } },
        detail: { select: { usageDate: true } },
      },
    });
    const due = candidates.filter((schedule) => {
      const at = fromDueColumns(schedule.dueDate, schedule.dueTime);
      return at > now && at <= soon;
    });
    const labels = await this.labelsOf(due.map((item) => item.bookingNo));
    return this.notifyOnce(
      due.map((schedule): NotificationDraft => ({
        recipientType: 'CUSTOMER',
        recipientCode: schedule.booking.bookingCusId,
        type: 'PAYMENT_DUE',
        message: this.describe(schedule.bookingNo, labels),
        // งวดที่ต้องชำระ = รายการย่อยของเรื่อง
        transId: schedule.bookingNo,
        transDetailId: schedule.payScheduleId,
      })),
      now,
    );
  }

  private slotLabels(slotIds: number[], slotById: Map<number, SlotRow>) {
    return sortedLabels(
      slotIds.flatMap((id) => {
        const slot = slotById.get(id);
        return slot ? [slot] : [];
      }),
    );
  }

  // รหัสช่องของแต่ละใบจอง สำหรับข้อความแจ้งเตือน
  private async labelsOf(bookingNos: string[]): Promise<Map<string, string[]>> {
    if (bookingNos.length === 0) return new Map();
    const [details, slots] = await Promise.all([
      this.prisma.bookingDetail.findMany({
        where: { bookingNo: { in: bookingNos } },
        select: {
          bookingNo: true,
          parkingSlotId: true,
        },
      }),
      loadActiveSlots(this.prisma),
    ]);
    const slotById = new Map(slots.map((slot) => [slot.id, slot]));
    const idsOf = new Map<string, Set<number>>();
    for (const detail of details) {
      const ids = idsOf.get(detail.bookingNo) ?? new Set<number>();
      ids.add(Number(detail.parkingSlotId));
      idsOf.set(detail.bookingNo, ids);
    }
    return new Map(
      [...idsOf.entries()].map(([bookingNo, ids]) => [
        bookingNo,
        this.slotLabels([...ids], slotById),
      ]),
    );
  }

  private describe(bookingNo: string, labels: Map<string, string[]>): string {
    return `${bookingNo} · ${(labels.get(bookingNo) ?? []).join(', ')}`;
  }
}
