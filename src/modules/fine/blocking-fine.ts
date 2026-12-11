import type { Prisma } from '@prisma/client';

// PaymentStatus ของค่าปรับที่จบแล้ว: P ชำระแล้ว, C ถูกยกเลิก
const CLOSED_STATUSES = ['P', 'C'];

// ค่าปรับที่ยังต้องชำระ
export const OPEN_FINE: Prisma.FineWhereInput = {
  isActive: true,
  paymentStatus: { notIn: CLOSED_STATUSES },
};

// Workflow ข้อ 3.1 และ 6: ค่าปรับค้างชำระปิดสิทธิ์จอง (= อยู่ใน Blacklist)
// ยกเว้นใบที่ผู้มีสิทธิ์อนุมัติยกเลิก Blacklist แล้ว (Fine.ApprovedDate) — ยังต้องชำระเหมือนเดิม แต่จองได้
// ใช้ที่เดียวกันทั้งการจอง การนำเข้าไฟล์ และหน้า Blacklist
export const BLOCKING_FINE: Prisma.FineWhereInput = {
  ...OPEN_FINE,
  approvedDate: null,
};
