import {
  BANGKOK_OFFSET,
  fromDbDate,
  toDbDate,
} from '../../../common/service-date.js';

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

// PaymentSchedule เก็บกำหนดชำระเป็น DueDate (Date) + DueTime (Time) ตามเวลาไทย
// คอลัมน์ Time รับ-ส่งผ่าน Prisma เป็น Date วันที่ 1970-01-01 UTC
export function toDueColumns(instant: Date): { dueDate: Date; dueTime: Date } {
  const local = new Date(instant.getTime() + BANGKOK_OFFSET_MS);
  const date = local.toISOString().slice(0, 10);
  return {
    dueDate: toDbDate(date),
    dueTime: new Date(
      Date.UTC(
        1970,
        0,
        1,
        local.getUTCHours(),
        local.getUTCMinutes(),
        local.getUTCSeconds(),
      ),
    ),
  };
}

// ข้อ 6.1 + Screen Design หน้า 10: วันที่ครบกำหนดเร็วที่สุด (อาจมีหลายวัน) ต้องจ่ายก่อนหรือจ่ายพร้อมวันอื่น
// จ่ายข้ามไปวันหลังแล้ววันนี้ค้าง ทั้งการจองจะถูกยกเลิก
export function firstDueDates(
  unpaid: { date: string; dueAt: Date }[],
): string[] {
  const first = earliestDue(unpaid.map(({ dueAt }) => dueAt));
  return unpaid
    .filter(({ dueAt }) => dueAt.getTime() === first?.getTime())
    .map(({ date }) => date);
}

// กำหนดชำระที่ใกล้ที่สุด (null = ไม่มีงวดค้าง) — เลยเวลานี้แล้วทั้งการจองถูกยกเลิก
export function earliestDue(dueAts: Date[]): Date | null {
  return dueAts.reduce<Date | null>(
    (first, dueAt) => (first === null || dueAt < first ? dueAt : first),
    null,
  );
}

export function fromDueColumns(dueDate: Date, dueTime: Date): Date {
  const time = dueTime.toISOString().slice(11, 19);
  return new Date(`${fromDbDate(dueDate)}T${time}${BANGKOK_OFFSET}`);
}
