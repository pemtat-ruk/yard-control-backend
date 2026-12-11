import { bangkokInstant } from '../../../common/service-date.js';

// QR ของ DMP (กสิกร) มีอายุ 10 นาที — 3 ธ.ค. 2569 (เดิม 5 นาที;
// Workflow ของ SA เขียน 15 วินาที) — ตั้งให้ตรงกับฝั่งธนาคาร ลูกค้าจะได้ไม่สแกน QR ที่ธนาคารปิดแล้ว
// หมดแล้วขอใหม่ได้จนถึงกำหนดชำระ; QR หมดอายุไม่ทำให้การจองถูกยกเลิก — ยกเลิกเมื่อเลยกำหนดชำระเท่านั้น
export const QR_MINUTES = 10;
// Workflow ข้อ 5: รายการนำเข้าต้องชำระ 1 วันภายใน 1 ชั่วโมง
export const IMPORT_DEPOSIT_MINUTES = 60;

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;

// กำหนดชำระเก็บละเอียดถึงวินาที (DueTime) จึงปัดลงก่อน ให้ค่าที่บันทึกกับค่าที่ใช้คำนวณตรงกัน
function afterMinutes(now: Date, minutes: number): Date {
  const at = now.getTime() + minutes * MS_PER_MINUTE;
  return new Date(Math.floor(at / MS_PER_SECOND) * MS_PER_SECOND);
}

const earlier = (a: Date, b: Date) => (a < b ? a : b);

// ถือช่องให้การจองที่ยังไม่ชำระถึงเมื่อไร (ขอ QR ใหม่แล้วไม่ต่อเวลา)
export function holdUntil(now: Date, holdMinutes: number): Date {
  return afterMinutes(now, holdMinutes);
}

// QR หมดอายุไม่เกินกำหนดชำระ จึงไม่มี QR ที่ยังจ่ายได้หลังการจองถูกยกเลิก
export function qrExpiresAt(now: Date, dueAt: Date): Date {
  return earlier(afterMinutes(now, QR_MINUTES), dueAt);
}

// กำหนดชำระ 1 วันแรกของรายการนำเข้า (หักเป็นค่าบริการวันสุดท้าย)
// ไม่เกินเที่ยงคืนก่อนวันแรก: ต้องชำระก่อนเริ่มใช้ช่อง
export function importDepositDueAt(now: Date, firstDate: string): Date {
  return earlier(
    afterMinutes(now, IMPORT_DEPOSIT_MINUTES),
    bangkokInstant(firstDate, 0),
  );
}
