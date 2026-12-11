import { vatIncluded, type VatBreakdown } from './vat.js';

// ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ (SRS ข้อ 5, Screen Design หน้า 18) — ไม่มีตารางเก็บแยก
// ทุกค่าได้จาก PaymentTransaction ที่ชำระแล้ว: เลขที่จาก ID, วันที่ออก = เวลาชำระ, ภาษีแยกจากยอดรวมภาษี
// [รอ SA] ถ้าต้องรันเลขที่ต่อเนื่องไม่ข้ามเลข ให้รันผ่าน DocumentRunnings แทน ID
// ถ้าอัตรา VAT เปลี่ยนในอนาคต ต้องเก็บประวัติอัตราพร้อมวันมีผล แล้วเลือกตามวันที่ชำระ (ใบเก่าต้องไม่เปลี่ยน)
const RECEIPT_PREFIX = 'RC';
const RECEIPT_NO_DIGITS = 8;

export type Receipt = {
  receiptNo: string;
  issuedAt: Date;
  vat: VatBreakdown;
};

export function receiptNoOf(paymentId: number | bigint): string {
  return `${RECEIPT_PREFIX}${String(paymentId).padStart(RECEIPT_NO_DIGITS, '0')}`;
}

// ใบเสร็จของรายการชำระ — มีเฉพาะรายการที่ชำระสำเร็จแล้ว
export function receiptOf(payment: {
  id: number | bigint;
  status: string;
  paidAt: Date | null;
  amount: { toString(): string };
}): Receipt | null {
  if (payment.status !== 'PAID' || payment.paidAt === null) return null;
  return {
    receiptNo: receiptNoOf(payment.id),
    issuedAt: payment.paidAt,
    vat: vatIncluded(Number(payment.amount)),
  };
}
