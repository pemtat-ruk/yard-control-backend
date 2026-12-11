import type { Request } from 'express';

export const SESSION_COOKIE = 'ycs_session';

// token จาก cookie ของคำขอ — token มีแค่ตัวอักษร base64url กับจุด จึงไม่ต้องถอดรหัส
// (ค่าผิดรูปแบบไม่ทำให้เกิดข้อผิดพลาด ลายเซ็นจะไม่ผ่านเอง)
export function readSessionToken(request: Request): string | undefined {
  const prefix = `${SESSION_COOKIE}=`;
  return request.headers.cookie
    ?.split('; ')
    .find((item) => item.startsWith(prefix))
    ?.slice(prefix.length);
}
