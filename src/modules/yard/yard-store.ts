import type { Prisma } from '@prisma/client';
import { fromDbDate, toDbDate } from '../../common/service-date.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { customerName } from '../auth/domain/customer.js';
import {
  summarizeDetails,
  type BookingShape,
} from '../booking/domain/booking-details.js';
import { isConfirmed } from '../booking/domain/booking-status.js';
import {
  isClosedDuring,
  type SlotControl,
  type TimeWindow,
} from './domain/slot-control.js';
import { compareSlotLabels } from './domain/slot-label.js';
import type { LayoutIndex } from '../layout/layout.service.js';
import type { SlotBaseStatus } from './domain/slot-status.js';

type Client = PrismaService | Prisma.TransactionClient;

// การจองที่ถือช่องจอดอยู่ (BookingStatus A = ปกติ รวมที่รอชำระเงิน)
export const HOLDING_BOOKING = { bookingStatus: 'A' } as const;

// code = ชื่อลาน: SA ไม่มีรหัสลาน หน้าเว็บใช้ชื่อลาน (ห้ามซ้ำ) เป็นตัวระบุลานและทำป้ายช่อง
export type LotRow = {
  id: number;
  code: string;
  name: string;
  isOpen: boolean;
};

export type SlotRow = {
  id: number; // ParkingSlotID
  lotId: number;
  lot: LotRow;
  code: string; // ParkingSlot.SlotCode
  baseStatus: SlotBaseStatus;
};

// ล็อกแถวช่องจนจบ transaction: การจอง ผลตรวจ และค่าปรับของช่องเดียวกันเข้าคิวกัน
// ล็อกช่องก่อนล็อกใบจองเสมอ และหลายช่องให้เรียงตามรหัส (กัน deadlock)
export async function lockSlot(
  tx: Prisma.TransactionClient,
  slotId: number,
): Promise<void> {
  await tx.$queryRaw`SELECT ParkingSlotID FROM ParkingSlot WITH (UPDLOCK, ROWLOCK) WHERE ParkingSlotID = ${slotId}`;
}

// ช่องที่ไม่ถูกลบ (ลบช่อง = ParkingSlot.Is_Active 0 เก็บแถวไว้ให้การจองเก่าอ้างถึง)
export const NOT_DELETED_SLOT = { isActive: true };

// ปิดลาน = ทุกช่องในลานมีการควบคุมสถานะ CLOSED ที่มีเหตุผลนี้ (ParkingSlotControl ของ SA)
// แยกจากการปิดทีละช่อง: เปิดลานกลับแล้วช่องที่ปิด/สงวนไว้เองยังคงสถานะเดิม
export const LOT_CLOSED_REASON = '[ปิดลาน]';

// การควบคุมที่ตั้งทีละช่อง (ไม่ใช่การปิดลาน) — Reason ว่างต้องนับด้วย (NOT ของ SQL ตัดแถว NULL ทิ้ง)
// ต้องเป็น AND: ใช้คู่กับ controlInEffect ด้วย spread ถ้าเป็น OR ชื่อเดียวกันจะทับเงื่อนไขเวลาสิ้นสุด
// (บั๊ก 30 พ.ย. 2569: ช่องที่เปิดกลับแล้วยังขึ้นว่าปิด)
export const SLOT_OWN_CONTROL = {
  AND: [{ OR: [{ reason: null }, { reason: { not: LOT_CLOSED_REASON } }] }],
} satisfies Prisma.ParkingSlotControlWhereInput;

// สถานะที่ตั้งด้วยมือซึ่งมีผลตอนนี้ (ParkingSlotControl): เริ่มแล้ว และยังไม่สิ้นสุด
export function controlInEffect(now: Date) {
  return {
    isActive: true,
    startDateTime: { lte: now },
    OR: [{ endDateTime: null }, { endDateTime: { gt: now } }],
  } satisfies Prisma.ParkingSlotControlWhereInput;
}

// ลานที่ยังไม่ถูกลบ: Parking.Is_Active = 0 คือลบลาน (แถวยังอยู่ให้การจองเก่าอ้างถึง) เหมือน ParkingSlot
export const ACTIVE_LOT = { isActive: true };

// ลานที่ปิดอยู่ตอนนี้ (มีช่องที่ถูกปิดด้วยการปิดลาน)
export async function closedLotIds(
  prisma: Client,
  now: Date = new Date(),
): Promise<Set<number>> {
  const rows = await prisma.parkingSlotControl.findMany({
    where: { ...controlInEffect(now), reason: LOT_CLOSED_REASON },
    select: { slot: { select: { parkingId: true } } },
  });
  return new Set(rows.map((row) => Number(row.slot.parkingId)));
}

export function lotFromDb(
  parking: { parkingId: bigint; parkingName: string },
  closed: Set<number>,
): LotRow {
  const id = Number(parking.parkingId);
  return {
    id,
    code: parking.parkingName,
    name: parking.parkingName,
    isOpen: !closed.has(id),
  };
}

// สถานะตั้งต้นของช่อง = การควบคุมสถานะล่าสุดที่มีผลอยู่ (ParkingSlotControl) ไม่มี = เปิด
export function slotFromDb(
  slot: {
    parkingSlotId: bigint;
    parkingId: bigint;
    slot: string;
    controls: { slotStatusCode: string }[];
  },
  lot: LotRow,
): SlotRow {
  const code = slot.controls[0]?.slotStatusCode;
  const baseStatus: SlotBaseStatus =
    code === 'CLOSED' ? 'CLOSED' : code === 'RESERVED' ? 'RESERVED' : 'OPEN';
  return {
    id: Number(slot.parkingSlotId),
    lotId: Number(slot.parkingId),
    lot,
    code: slot.slot,
    baseStatus,
  };
}

// เรียงตามลาน (ลำดับที่สร้าง) แล้วเลขช่องแบบตัวเลข (2 ก่อน 10) — ฐานข้อมูลเรียงรหัสแบบตัวอักษร จึงเรียงต่อในหน่วยความจำ
export async function loadActiveSlots(
  prisma: Client,
  where: Prisma.ParkingSlotWhereInput = {},
): Promise<SlotRow[]> {
  const [slots, closed] = await Promise.all([
    prisma.parkingSlot.findMany({
      where: { ...where, ...NOT_DELETED_SLOT, parking: ACTIVE_LOT },
      include: {
        parking: { select: { parkingId: true, parkingName: true } },
        controls: {
          where: { ...controlInEffect(new Date()), ...SLOT_OWN_CONTROL },
          orderBy: { startDateTime: 'desc' },
          take: 1,
          select: { slotStatusCode: true },
        },
      },
    }),
    closedLotIds(prisma),
  ]);
  return slots
    .map((slot) => slotFromDb(slot, lotFromDb(slot.parking, closed)))
    .sort((a, b) => a.lotId - b.lotId || compareSlotLabels(a.code, b.code));
}

// ช่องปิดในช่วงเวลาที่จะใช้ไหม (ปิดทีละช่อง หรือปิดทั้งลาน) รวมที่ตั้งไว้ล่วงหน้า
// โหลดครั้งเดียวสำหรับทุกช่อง แล้วถามได้หลายช่วงเวลา — from = เวลาเร็วที่สุดที่จะถาม
export async function loadClosures(
  prisma: Client,
  slots: SlotRow[],
  from: Date,
): Promise<(slot: SlotRow, window: TimeWindow) => boolean> {
  const notEnded = {
    isActive: true,
    OR: [{ endDateTime: null }, { endDateTime: { gt: from } }],
  } satisfies Prisma.ParkingSlotControlWhereInput;
  const select = {
    parkingSlotId: true,
    slotStatusCode: true,
    startDateTime: true,
    endDateTime: true,
    slot: { select: { parkingId: true } },
  } satisfies Prisma.ParkingSlotControlSelect;
  const [own, lots] = await Promise.all([
    prisma.parkingSlotControl.findMany({
      where: {
        ...notEnded,
        ...SLOT_OWN_CONTROL,
        parkingSlotId: { in: slots.map((slot) => BigInt(slot.id)) },
      },
      select,
    }),
    prisma.parkingSlotControl.findMany({
      where: {
        ...notEnded,
        reason: LOT_CLOSED_REASON,
        slot: {
          parkingId: {
            in: [...new Set(slots.map((slot) => slot.lotId))].map(BigInt),
          },
        },
      },
      select,
    }),
  ]);
  const toControl = (row: (typeof own)[number]): SlotControl => ({
    status: row.slotStatusCode,
    startsAt: row.startDateTime,
    endsAt: row.endDateTime,
  });
  const bySlot = groupControls(own, (row) => row.parkingSlotId, toControl);
  const byLot = groupControls(lots, (row) => row.slot.parkingId, toControl);
  return (slot, window) =>
    isClosedDuring(bySlot.get(slot.id) ?? [], window) ||
    isClosedDuring(byLot.get(slot.lotId) ?? [], window);
}

function groupControls<T>(
  rows: T[],
  idOf: (row: T) => bigint,
  toControl: (row: T) => SlotControl,
): Map<number, SlotControl[]> {
  const groups = new Map<number, SlotControl[]>();
  for (const row of rows) {
    const id = Number(idOf(row));
    const group = groups.get(id);
    if (group) group.push(toControl(row));
    else groups.set(id, [toControl(row)]);
  }
  return groups;
}

// ช่องที่อยู่ในผัง (เวอร์ชันที่มีผล) ทุกวันที่ระบุ — ผังตั้งล่วงหน้าได้ ช่องใหม่/ช่องที่เอาออกจึงขึ้นกับวัน
export function slotsOnDates(
  slots: SlotRow[],
  index: LayoutIndex,
  dates: string[],
): SlotRow[] {
  return slots.filter((slot) => index.hasSlotOnAll(slot.lotId, slot.id, dates));
}

export type OccupancyRow = {
  slotId: number;
  serviceDate: string;
  roundIndex: number;
  bookingNo: string;
};

// ช่อง × วัน × รอบที่การจองที่ยังถืออยู่ใช้ (BookingDetail) ในช่วงวัน
export async function loadOccupancies(
  prisma: Client,
  range: { from: string; to: string },
  filter: {
    roundIndexes?: number[];
    slotIds?: number[];
    bookingNo?: { not: string };
  } = {},
): Promise<OccupancyRow[]> {
  const rows = await prisma.bookingDetail.findMany({
    where: {
      usageDate: { gte: toDbDate(range.from), lte: toDbDate(range.to) },
      booking: HOLDING_BOOKING,
      ...(filter.bookingNo ? { bookingNo: filter.bookingNo } : {}),
      ...(filter.roundIndexes
        ? {
            round: {
              roundSequence: { in: filter.roundIndexes.map((i) => i + 1) },
            },
          }
        : {}),
      ...(filter.slotIds ? { parkingSlotId: { in: filter.slotIds } } : {}),
    },
    select: {
      bookingNo: true,
      usageDate: true,
      round: { select: { roundSequence: true } },
      parkingSlotId: true,
    },
  });
  return rows.map((row) => ({
    slotId: Number(row.parkingSlotId),
    serviceDate: fromDbDate(row.usageDate),
    roundIndex: row.round.roundSequence - 1,
    bookingNo: row.bookingNo,
  }));
}

export type BookingUsage = {
  bookingNo: string;
  customerId: string; // CusId
  customerName: string;
  // ชำระงวดแรกแล้ว (การจองที่ยังไม่ชำระไม่นับเป็นการจอดเกินเวลา)
  paid: boolean;
} & BookingShape;

// การจองที่ยังถืออยู่และมีวันใช้งานในช่วง — สรุปเป็นวัน รอบ และช่อง (เฉพาะวันในช่วง)
export async function loadBookingUsages(
  prisma: Client,
  range: { from: string; to: string },
  roundsPerDay: (serviceDate: string) => number,
  where: Prisma.BookingHeaderWhereInput = {},
): Promise<BookingUsage[]> {
  const rows = await prisma.bookingDetail.findMany({
    where: {
      usageDate: { gte: toDbDate(range.from), lte: toDbDate(range.to) },
      booking: { ...HOLDING_BOOKING, ...where },
    },
    select: {
      bookingNo: true,
      usageDate: true,
      round: { select: { roundSequence: true } },
      parkingSlotId: true,
      booking: {
        select: {
          bookingCusId: true,
          bookingStatus: true,
          paymentStatus: true,
          bookingChannel: true,
          customer: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  const byBooking = new Map<string, typeof rows>();
  for (const row of rows) {
    byBooking.set(row.bookingNo, [
      ...(byBooking.get(row.bookingNo) ?? []),
      row,
    ]);
  }
  return [...byBooking.entries()].map(([bookingNo, details]) => {
    const { booking } = details[0];
    const firstDate = details
      .map((detail) => fromDbDate(detail.usageDate))
      .sort()[0];
    return {
      bookingNo,
      customerId: booking.bookingCusId,
      customerName: customerName(booking.customer),
      paid: isConfirmed(booking),
      ...summarizeDetails(
        details.map((detail) => ({
          serviceDate: fromDbDate(detail.usageDate),
          roundIndex: detail.round.roundSequence - 1,
          slotId: Number(detail.parkingSlotId),
        })),
        roundsPerDay(firstDate),
      ),
    };
  });
}
