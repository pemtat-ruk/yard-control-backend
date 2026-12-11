import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Throttle, type ThrottlerOptions } from '@nestjs/throttler';

const WINDOW_MS = 60_000;
// ต่อบัญชี: กันเดารหัสของคนเดียว
const MAX_PER_ACCOUNT = 10;
// ต่อ IP รวมทุกบัญชี: กันไล่เบอร์ไปเรื่อยๆ — สูงกว่าต่อบัญชี เพราะหลายคนใช้อินเทอร์เน็ตเดียวกันได้
const MAX_PER_IP = 30;
const SIGN_IN_LIMIT_KEY = 'signInLimit';

// บัญชีที่คำขอใช้จริงตามประเภทผู้ใช้ — ห้ามใช้ช่องอื่นในคำขอ (เคยใส่รหัสพนักงานปลอมในคำขอของลูกค้าเพื่อเริ่มนับใหม่ได้)
// รหัสพนักงานเหลือแค่ A–Z และ 0–9: ตัวเต็มความกว้างหรืออักขระที่มองไม่เห็น ซึ่งฐานข้อมูลถือว่าเป็นรหัสเดียวกัน ต้องนับรวมกัน
export function accountOf(body: unknown): string {
  const { userType, employeeCode, phone } = (body ?? {}) as Record<
    string,
    unknown
  >;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return userType === 'EMPLOYEE'
    ? `employee:${text(employeeCode)
        .normalize('NFKC')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')}`
    : `customer:${text(phone).trim()}`;
}

// ตัวนับต่อบัญชี (ใส่ใน ThrottlerModule) — ทำงานเฉพาะ endpoint ที่ติด @LimitSignIn()
export const ACCOUNT_LIMIT: ThrottlerOptions = {
  name: 'account',
  ttl: WINDOW_MS,
  limit: MAX_PER_ACCOUNT,
  skipIf: (context) =>
    Reflect.getMetadata(SIGN_IN_LIMIT_KEY, context.getHandler()) !== true,
  getTracker: (req) => `${String(req.ip)}|${accountOf(req.body)}`,
};

// endpoint ที่ใช้เดารหัสหรือไล่เบอร์ได้ (เข้าสู่ระบบ ลงทะเบียน ตรวจลูกค้า): จำกัดทั้งต่อ IP และต่อบัญชี
export const LimitSignIn = () =>
  applyDecorators(
    SetMetadata(SIGN_IN_LIMIT_KEY, true),
    Throttle({ default: { limit: MAX_PER_IP, ttl: WINDOW_MS } }),
  );
