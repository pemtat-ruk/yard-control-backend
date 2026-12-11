import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

// เข้าสู่ระบบด้วย LINE
// OAuth 2.1 + OpenID Connect ของ LINE: https://developers.line.biz/en/reference/line-login/
export const LINE_AUTHORIZE_URL =
  'https://access.line.me/oauth2/v2.1/authorize';
export const LINE_TOKEN_URL = 'https://api.line.me/oauth2/v2.1/token';
export const LINE_VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';

// LINE userId = "U" + ตัวเลขฐานสิบหก 32 ตัว (คอลัมน์ LineUserID ใน CRM)
const LINE_USER_ID = /^U[0-9a-f]{32}$/i;
export const isLineUserId = (value: string): boolean =>
  LINE_USER_ID.test(value);

// state / nonce / code_verifier: สุ่ม 32 ไบต์ (code_verifier ต้องยาว 43–128 ตัว)
const RANDOM_BYTES = 32;
const random = () => randomBytes(RANDOM_BYTES).toString('base64url');

export const LANGS = ['th', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export const langOf = (value: unknown): Lang =>
  LANGS.find((lang) => lang === value) ?? 'th';

// ค่าที่ต้องจำระหว่างพาไป LINE และกลับมา — เก็บใน cookie ที่เซ็นแล้ว ไม่ต้องมีตารางเพิ่ม
export type LineState = {
  state: string; // กันคำขอปลอมที่ไม่ได้เริ่มจากเบราว์เซอร์นี้
  nonce: string; // ผูก id_token กับคำขอนี้ เอา token เก่ามาใช้ซ้ำไม่ได้
  verifier: string; // PKCE: code ที่หลุดระหว่างทางแลก token ไม่ได้
  lang: Lang;
  expiresAt: number; // ms
};

// ลูกค้ามีเวลากดอนุญาตที่หน้า LINE ได้เท่านี้
export const LINE_STATE_TTL_MS = 10 * 60 * 1000;

export function newLineState(lang: Lang, now: Date): LineState {
  return {
    state: random(),
    nonce: random(),
    verifier: random(),
    lang,
    expiresAt: now.getTime() + LINE_STATE_TTL_MS,
  };
}

export const codeChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

export function authorizeUrl(input: {
  channelId: string;
  callbackUrl: string;
  state: LineState;
}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: input.channelId,
    redirect_uri: input.callbackUrl,
    state: input.state.state,
    // openid = ได้ id_token ที่มี userId; profile = LINE ไม่ให้ขอ openid อย่างเดียว — ไม่ขออีเมล
    scope: 'openid profile',
    nonce: input.state.nonce,
    // ลูกค้าที่ยังไม่ได้เป็นเพื่อน OA เห็นตัวเลือกเพิ่มเพื่อน (ไม่บังคับ)
    bot_prompt: 'normal',
    code_challenge: codeChallenge(input.state.verifier),
    code_challenge_method: 'S256',
    ui_locales: input.state.lang,
  });
  return `${LINE_AUTHORIZE_URL}?${params.toString()}`;
}

const sign = (body: string, secret: string) =>
  createHmac('sha256', secret).update(`line-state.${body}`).digest('base64url');

export function sealLineState(value: LineState, secret: string): string {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

// null = ไม่มี / ถูกแก้ / หมดอายุ / ผิดรูปแบบ
export function openLineState(
  token: string | undefined,
  secret: string,
  now: Date,
): LineState | null {
  const [body, signature, extra] = (token ?? '').split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return null;
  }
  try {
    const value = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as Partial<LineState>;
    const text = (item: unknown) => typeof item === 'string' && item !== '';
    if (
      !text(value.state) ||
      !text(value.nonce) ||
      !text(value.verifier) ||
      typeof value.expiresAt !== 'number' ||
      value.expiresAt <= now.getTime()
    ) {
      return null;
    }
    return { ...(value as LineState), lang: langOf(value.lang) };
  } catch {
    return null;
  }
}

// state ที่ LINE ส่งกลับต้องตรงกับที่เราเก็บไว้ (เทียบแบบเวลาคงที่)
export function sameState(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ผลที่หน้าเข้าสู่ระบบแสดงหลังกลับจาก LINE (?line=...) — ไม่บอกรายละเอียดภายใน
export type LineLoginResult =
  | 'cancelled'
  | 'expired'
  | 'not-registered'
  | 'inactive'
  | 'unavailable'
  | 'failed';
