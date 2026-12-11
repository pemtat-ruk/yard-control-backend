import type { Prisma } from '@prisma/client';

// ล็อกใบจองจนจบ transaction: ออก QR รับเงิน และยกเลิกใบเดียวกันต้องทำทีละอย่าง
// (ไม่ล็อก = รับเงินกับยกเลิกเกิดพร้อมกันได้ เงินเข้าแล้วแต่ใบถูกยกเลิก) — ผู้เรียกต้องอ่านสถานะใหม่หลังล็อก
export async function lockBooking(
  tx: Prisma.TransactionClient,
  bookingNo: string,
): Promise<void> {
  await tx.$queryRaw`SELECT BookingNo FROM BookingHeader WITH (UPDLOCK, ROWLOCK) WHERE BookingNo = ${bookingNo}`;
}
