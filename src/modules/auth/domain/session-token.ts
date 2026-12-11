import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// session token = "<payload แบบ base64url>.<ลายเซ็น HMAC-SHA256>"
// payload มีแค่รหัส session (ใช้ตอนออกจากระบบ) ผู้ใช้ (E:<EmpCode> หรือ C:<CusId>) และเวลาหมดอายุ — สิทธิ์โหลดจากฐานข้อมูลทุก request จึงถอนสิทธิ์แล้วมีผลทันที
const SEPARATOR = '.';
const MS_PER_HOUR = 60 * 60 * 1000;
const ID_BYTES = 16;

export type Session = { id: string; subject: string; expiresAt: number };

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

export function createSessionToken(
  subject: string,
  secret: string,
  ttlHours: number,
  now: Date,
): string {
  const payload: Session = {
    id: randomBytes(ID_BYTES).toString('hex'),
    subject,
    expiresAt: now.getTime() + ttlHours * MS_PER_HOUR,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}${SEPARATOR}${sign(body, secret)}`;
}

// คืน session หรือ null เมื่อ token ถูกแก้ หมดอายุ หรือผิดรูปแบบ
export function verifySessionToken(
  token: string | undefined,
  secret: string,
  now: Date,
): Session | null {
  if (!token) return null;
  const [body, signature, ...rest] = token.split(SEPARATOR);
  if (!body || !signature || rest.length > 0) return null;

  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString(),
    ) as Partial<Session>;
    if (typeof payload.id !== 'string' || !payload.id) return null;
    if (typeof payload.subject !== 'string' || !payload.subject) return null;
    if (typeof payload.expiresAt !== 'number') return null;
    const { id, subject, expiresAt } = payload;
    return expiresAt > now.getTime() ? { id, subject, expiresAt } : null;
  } catch {
    return null;
  }
}
