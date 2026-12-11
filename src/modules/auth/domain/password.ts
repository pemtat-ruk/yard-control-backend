import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

// เก็บรหัสผ่านเป็น "scrypt$<salt>$<hash>" — ไม่เก็บและไม่ log รหัสผ่านจริง
const SCHEME = 'scrypt';
const SALT_BYTES = 16;
const KEY_BYTES = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  const hash = scryptSync(password, salt, KEY_BYTES).toString('hex');
  return [SCHEME, salt, hash].join('$');
}

// เทียบข้อความแบบใช้เวลาเท่ากันทุกครั้ง (กันเดารหัสจากเวลาตอบ) — แปลงเป็น SHA-256 ให้ยาวเท่ากันก่อน
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// รหัสผ่านใน vwEmployee_List (ICORD2) เก็บเป็นข้อความธรรมดา char(20) เติมช่องว่างท้าย — SA ยืนยัน 27 พ.ย. 2569
// ค่าที่ขึ้นต้นด้วย "scrypt$" คือ hash ของ YCS (view จำลองบนเครื่อง dev) ตรวจแบบ hash
export function verifyPassword(
  password: string,
  stored: string | null,
): boolean {
  if (stored === null || stored.trim() === '' || password === '') return false;
  if (!stored.startsWith(`${SCHEME}$`)) {
    return sameText(password, stored.trimEnd());
  }
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== SCHEME || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const given = scryptSync(password, salt, expected.length);
  return timingSafeEqual(expected, given);
}
