import type { Prisma } from '@prisma/client';
import { fromDbDate } from '../../common/service-date.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import { type VatBreakdown } from '../payment/domain/vat.js';
import { receiptOf } from '../payment/domain/receipt.js';
import { earliestDue, fromDueColumns } from '../payment/domain/due.js';
import type { PaymentPlan } from '../payment/domain/schedule.js';
import { SLOT_WITH_LOT, sortedDbLabels } from '../yard/domain/slot-label.js';
import {
  summarizeDetails,
  type BookingShape,
} from './domain/booking-details.js';
import {
  bookingStatusOf,
  bookingTypeOf,
  cancelReasonOf,
  PAY_PAID,
  PAY_WAITING,
  paymentPlanOf,
  ticketNoFor,
  type BookingStatus,
} from './domain/booking-status.js';
import { roundLabel, roundsPerDay, type BookingType } from './domain/rounds.js';
import type { ScheduleResolver } from '../rounds/rounds.service.js';

export type BookingView = {
  id: string; // BookingNo
  bookingNo: string;
  type: BookingType;
  plan: PaymentPlan;
  status: BookingStatus;
  cancelReason: string | null;
  customerName: string;
  // ตั๋ว/ใบเสร็จแสดงประเภทลูกค้าและเบอร์เสื้อแรงงาน ("แรงงานเสื้อเขียว · เขียว 018") ตามแบบของจริง
  customerType: 'GREEN_SHIRT' | 'BUYER';
  // CRMCustomer.LaborColor (รหัส ColorsStatus: G R B Y S) และ CoatNo — ผู้ซื้อหรือยังไม่มีข้อมูล = null
  shirtColor: string | null;
  shirtNo: number | null;
  startDate: string;
  endDate: string;
  roundLabel: string;
  // ลำดับรอบแรกในวัน (0 = รอบแรก) — ตั๋ว/ใบเสร็จแสดง "รอบที่ 1" ตามแบบของจริง
  startRound: number;
  roundCount: number;
  slots: string[];
  // id ของช่อง (ไม่ซ้ำ เรียงจากน้อยไปมาก) — ลิงก์ "จองเหมือนครั้งก่อน" ส่งไปเลือกช่องเดิมในหน้าจอง
  slotIds: number[];
  totalAmount: number;
  paidAmount: number;
  // QR ที่รอสแกน และวันบริการที่ QR นี้ชำระ (dates)
  // ยังไม่เคยชำระ (PENDING_PAYMENT): QR ล่าสุด แม้หมดอายุแล้ว (ขอใหม่ได้) และ expiresAt = หมดเวลาถือช่อง
  pendingPayment: {
    id: number;
    amount: number;
    expiresAt: string;
    dates: string[];
  } | null;
  days: { date: string; amount: number; dueAt: string; paid: boolean }[];
  tickets: { ticketNo: string; serviceDate: string }[];
  // ใบเสร็จ: เลขธุรกรรมของการชำระ และวันบริการที่ใบนี้ชำระ (ข้อ 5 หลักฐานการชำระ)
  receipts: {
    receiptNo: string;
    transactionNo: string;
    amount: number;
    // ใบกำกับภาษีอย่างย่อ: ยอดรวมภาษีแล้ว แยกมูลค่าก่อนภาษีและภาษี
    vat: VatBreakdown;
    issuedAt: string;
    dates: string[];
  }[];
};

// ใบจอง + รายละเอียด + งวดชำระ + ธุรกรรม QR — ทุกส่วนที่แสดงการจองโหลดด้วย include นี้
export const BOOKING_INCLUDE = {
  customer: {
    select: {
      firstName: true,
      lastName: true,
      cusType: true,
      laborColor: true,
      coatNo: true,
    },
  },
  details: {
    select: {
      bookingDetailId: true,
      usageDate: true,
      round: { select: { roundSequence: true } },
      parkingSlotId: true,
      slot: { select: SLOT_WITH_LOT },
    },
  },
  schedules: {
    orderBy: { sequenceNo: 'asc' },
    include: {
      detail: { select: { usageDate: true } },
      // QR ที่ครอบคลุมงวดนี้ — ธุรกรรมของใบจองได้จากตรงนี้ (TransID ไม่มี FK ไปใบจอง)
      paymentDetails: { select: { payment: true } },
    },
  },
} satisfies Prisma.BookingHeaderInclude;

export type BookingRecord = Prisma.BookingHeaderGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

// วันบริการของงวด: วันของ BookingDetail ที่งวดอ้าง (ไม่มี = วันกำหนดชำระ)
export function scheduleDate(schedule: BookingRecord['schedules'][number]) {
  return fromDbDate(schedule.detail?.usageDate ?? schedule.dueDate);
}

export function shapeOf(
  booking: Pick<BookingRecord, 'details'>,
  scheduleFor: ScheduleResolver,
): BookingShape {
  const keys = booking.details.map((detail) => ({
    serviceDate: fromDbDate(detail.usageDate),
    roundIndex: detail.round.roundSequence - 1,
    slotId: Number(detail.parkingSlotId),
  }));
  const firstDate = keys.map((key) => key.serviceDate).sort()[0];
  return summarizeDetails(
    keys,
    firstDate ? roundsPerDay(scheduleFor(firstDate)) : 1,
  );
}

type BookingPayment =
  BookingRecord['schedules'][number]['paymentDetails'][number]['payment'];

// ธุรกรรม QR ของใบจอง (ไม่ซ้ำ เรียงตามลำดับที่ออก) — QR ที่หมดอายุถูกตัดรายการย่อยออก จึงไม่อยู่ในนี้
// ยกเว้น QR ล่าสุดของการจองที่ยังไม่เคยชำระ (ยังถือช่องอยู่ ต้องรู้ว่าจะขอใหม่ของวันไหน)
export function paymentsOf(booking: Pick<BookingRecord, 'schedules'>) {
  const byId = new Map<bigint, BookingPayment>();
  for (const schedule of booking.schedules) {
    for (const item of schedule.paymentDetails) {
      byId.set(item.payment.id, item.payment);
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

function sumAmounts(items: { amount: number }[]): number {
  return items.reduce((total, item) => total + item.amount, 0);
}

export function toBookingView(
  booking: BookingRecord,
  now: Date,
  today: string,
  scheduleFor: ScheduleResolver,
): BookingView {
  const shape = shapeOf(booking, scheduleFor);
  const startDate = shape.dates[0] ?? today;
  const endDate = shape.dates.at(-1) ?? startDate;
  const status = bookingStatusOf(booking, endDate, today);
  const payments = paymentsOf(booking);
  const heldUntil =
    status === 'PENDING_PAYMENT'
      ? earliestDue(
          booking.schedules
            .filter((schedule) => schedule.paymentStatus === PAY_WAITING)
            .map(({ dueDate, dueTime }) => fromDueColumns(dueDate, dueTime)),
        )
      : null;
  const held = heldUntil !== null && heldUntil > now;
  const pending = held
    ? payments.filter((payment) => payment.status !== 'PAID').at(-1)
    : payments.find(
        (payment) => payment.status === 'PENDING' && payment.expiresAt > now,
      );
  const datesOf = (paymentId: bigint) =>
    booking.schedules
      .filter((schedule) =>
        schedule.paymentDetails.some((item) => item.payment.id === paymentId),
      )
      .map(scheduleDate);
  const days = booking.schedules.map((schedule) => ({
    date: scheduleDate(schedule),
    amount: Number(schedule.amountDue),
    dueAt: fromDueColumns(schedule.dueDate, schedule.dueTime).toISOString(),
    paid: schedule.paymentStatus === PAY_PAID,
  }));
  return {
    id: booking.bookingNo,
    bookingNo: booking.bookingNo,
    type: bookingTypeOf(booking.bookingType),
    plan: paymentPlanOf(booking.paymentType),
    status,
    cancelReason: cancelReasonOf(booking),
    customerName: customerName(booking.customer),
    customerType: userTypeOf(booking.customer.cusType),
    shirtColor: booking.customer.laborColor,
    shirtNo: booking.customer.coatNo,
    startDate,
    endDate,
    roundLabel: roundLabel(shape.startRound, scheduleFor(startDate)),
    startRound: shape.startRound,
    roundCount: shape.roundCount,
    slots: sortedDbLabels(booking.details.map((detail) => detail.slot)),
    slotIds: [
      ...new Set(booking.details.map((detail) => Number(detail.parkingSlotId))),
    ].sort((a, b) => a - b),
    totalAmount: Number(booking.totalAmount),
    paidAmount: sumAmounts(days.filter((day) => day.paid)),
    pendingPayment: pending
      ? {
          id: Number(pending.id),
          amount: Number(pending.amount),
          expiresAt: (held ? heldUntil : pending.expiresAt).toISOString(),
          dates: datesOf(pending.id),
        }
      : null,
    days,
    tickets: days
      .filter((day) => day.paid)
      .map((day) => ({
        ticketNo: ticketNoFor(booking.bookingNo, day.date),
        serviceDate: day.date,
      })),
    receipts: payments.flatMap((payment) => {
      const receipt = receiptOf(payment);
      return receipt
        ? [
            {
              receiptNo: receipt.receiptNo,
              transactionNo: payment.transactionNo,
              amount: Number(payment.amount),
              vat: receipt.vat,
              issuedAt: receipt.issuedAt.toISOString(),
              dates: datesOf(payment.id),
            },
          ]
        : [];
    }),
  };
}
