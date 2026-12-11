import { createHash, timingSafeEqual } from 'node:crypto';

// QR Payment ของกสิกรผ่านระบบ Ewallet ของตลาด (เอกสาร "API Payment Gateway - YCS", 2 ธ.ค. 2569)
// GenQRPayment: เราขอ QR / CallbackQRPayment: ระบบนั้นแจ้งผลการจ่ายมาที่ endpoint ของเรา
// ไฟล์นี้มีแต่กติกา (ไม่เรียกเครือข่าย) เพื่อทดสอบได้ครบ

const CENTS_PER_BAHT = 100;
// ยอดเงินในเอกสารเป็น string(8,2) ตอนขอ และ number ตอนแจ้งผล — รับทั้งสองแบบ ไม่เกิน 2 ตำแหน่ง
const AMOUNT_TEXT = /^\d{1,8}(\.\d{1,2})?$/;
const SUCCESS_STATUS = '00';
const THB = 'THB';
// ข้อความยาวสุดในเอกสารคือ qrCode string(250) — ยาวกว่านี้ถือว่าผิดรูป
const TEXT_MAX = 250;

// Basic base64(partnerId:partnerSecret) ตามเอกสาร
export function basicAuth(partnerId: string, partnerSecret: string): string {
  return `Basic ${Buffer.from(`${partnerId}:${partnerSecret}`).toString('base64')}`;
}

// ยอดเงินเป็นสตางค์ (จำนวนเต็ม) เพื่อเทียบให้ตรงทุกสตางค์ — อ่านไม่ได้ = null
export function toCents(value: unknown): number | null {
  const text =
    typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : typeof value === 'string'
        ? value.trim()
        : '';
  if (!AMOUNT_TEXT.test(text)) return null;
  const [baht, satang = ''] = text.split('.');
  return Number(baht) * CENTS_PER_BAHT + Number(satang.padEnd(2, '0'));
}

// ระบบ Ewallet ของตลาดรับคำขอ QR จากหลายระบบ — reference4 บอกว่ารายการนี้มาจาก YCS
// (ค่าคงที่ ไม่ใช้ TRANSACTION_PREFIX เพราะ prefix ตั้งเปลี่ยนได้แต่ชื่อระบบไม่เปลี่ยน)
export const SYSTEM_REFERENCE = 'YCS';

// reference1 = เลขธุรกรรมของเรา (PaymentTransNo) ใช้จับคู่ตอนแจ้งผลกลับ
export function qrRequestBody(
  transactionNo: string,
  amount: number,
): { txnAmount: string; reference1: string; reference4: string } {
  return {
    txnAmount: amount.toFixed(2),
    reference1: transactionNo,
    reference4: SYSTEM_REFERENCE,
  };
}

function text(value: unknown): string | null {
  return typeof value === 'string' &&
    value.trim() !== '' &&
    value.length <= TEXT_MAX
    ? value.trim()
    : null;
}

export type QrAnswer = { qrPayload: string; partnerTxnUid: string | null };

// คำตอบตอนขอ QR: ต้องมีข้อความ QR และยอด/reference1 ต้องตรงกับที่ขอ ไม่งั้นไม่ให้ลูกค้าสแกน
export function readQrAnswer(
  body: unknown,
  expected: { transactionNo: string; amount: number },
): QrAnswer | null {
  if (typeof body !== 'object' || body === null) return null;
  const answer = body as Record<string, unknown>;
  const qrPayload = text(answer.qrCode);
  if (!qrPayload) return null;
  if (text(answer.reference1) !== expected.transactionNo) return null;
  if (toCents(answer.txnAmount) !== toCents(expected.amount.toFixed(2))) {
    return null;
  }
  return { qrPayload, partnerTxnUid: text(answer.partnerTxnUid) };
}

export type GatewayCallback = {
  partnerId: string;
  paid: boolean; // statusCode 00
  reference1: string;
  amountCents: number | null;
  currency: string | null;
  partnerTxnUid: string | null;
  txnNo: string | null;
  errorCode: string | null;
  // ระบบที่ขอ QR (reference4 ที่เราส่งไป) — null = ผู้ส่งไม่ได้ส่งมา
  system: string | null;
};

// อ่านเฉพาะช่องที่ใช้ — ไม่เก็บเลขบัตร (cardNo) หรือข้อมูลอื่นของผู้จ่าย
export function readCallback(body: unknown): GatewayCallback | null {
  if (typeof body !== 'object' || body === null) return null;
  const callback = body as Record<string, unknown>;
  const partnerId = text(callback.partnerId);
  const statusCode = text(callback.statusCode);
  const reference1 = text(callback.reference1);
  if (!partnerId || !statusCode || !reference1) return null;
  return {
    partnerId,
    paid: statusCode === SUCCESS_STATUS,
    reference1,
    amountCents: toCents(callback.txnAmount),
    currency: text(callback.txnCurrencyCode),
    partnerTxnUid: text(callback.partnerTxnUid),
    txnNo: text(callback.txnNo),
    errorCode: text(callback.errorCode),
    system: text(callback.reference4),
  };
}

export type CallbackDecision =
  | 'SETTLE'
  | 'NOT_PAID' // ธนาคารแจ้งว่าไม่สำเร็จ
  | 'WRONG_PARTNER'
  | 'UNKNOWN_PAYMENT'
  | 'WRONG_AMOUNT'; // ยอดหรือสกุลเงินไม่ตรงกับรายการของเรา

// ตัดสินจากข้อมูลของเราเอง ไม่เชื่อยอดในข้อความแจ้งผล
// partnerId ของ callback เป็นรหัสของตลาด (ใช้ร่วมกันทุกระบบของตลาด) จึงดู reference4 ด้วย:
// ส่งมาแล้วไม่ใช่ YCS = รายการของระบบอื่น
export function decideCallback(
  callback: GatewayCallback,
  ourPartnerId: string,
  payment: { amountCents: number } | null,
): CallbackDecision {
  if (!sameSecret(callback.partnerId, ourPartnerId)) return 'WRONG_PARTNER';
  if (callback.system !== null && callback.system !== SYSTEM_REFERENCE) {
    return 'WRONG_PARTNER';
  }
  if (!payment) return 'UNKNOWN_PAYMENT';
  if (!callback.paid) return 'NOT_PAID';
  if (callback.currency !== null && callback.currency !== THB) {
    return 'WRONG_AMOUNT';
  }
  if (callback.amountCents !== payment.amountCents) return 'WRONG_AMOUNT';
  return 'SETTLE';
}

// เทียบค่าลับโดยใช้เวลาเท่ากันทุกกรณี (hash ก่อนให้ความยาวเท่ากัน)
export function sameSecret(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || expected === '') return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
