// ค่าจาก environment ทั้งหมดอ่านที่นี่ที่เดียว — ไฟล์อื่นห้ามอ่าน process.env ตรงๆ
// ค่าที่ผิดทำให้แอปไม่เริ่มทำงาน ดีกว่ารันต่อด้วยค่าผิดโดยไม่มีใครรู้
const DEFAULT_PORT = 4000;
// เครื่องพัฒนารับเฉพาะคำขอจากเครื่องเดียวกัน (ต่อข้อมูลจริงได้ จึงไม่เปิดให้ทั้งเครือข่าย)
const DEV_LISTEN_HOST = 'localhost';
const PRODUCTION_LISTEN_HOST = '0.0.0.0';
const DEFAULT_WEB_ORIGIN = 'http://localhost:3000';
const DEFAULT_PRICE_PER_SLOT_ROUND = 100;
const DEFAULT_TRUST_PROXY_HOPS = 0;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 300;
const DEFAULT_LOG_LEVEL = 'info';
const TEST_LOG_LEVEL = 'silent';
const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];
const ANY_ORIGIN = '*';
const DEV_AUTH_SECRET = 'dev-only-secret-change-me-in-production';
const MIN_AUTH_SECRET_LENGTH = 32;
const DEFAULT_SESSION_TTL_HOURS = 8;
const DEFAULT_QR_TTL_MINUTES = 15;
const DEFAULT_FINE_PAYMENT_DAYS = 7;
const DEFAULT_NOTIFY_BEFORE_MINUTES = 15;
const DEFAULT_TRANSACTION_PREFIX = 'YCS';
// PaymentTransaction.PaymentTransNo ของ SA ยาว 20 ตัว = รหัสนำหน้า + เวลา 12 หลัก + เลขสุ่ม 4 หลัก
const MAX_TRANSACTION_PREFIX_LENGTH = 4;
// prefix ของเลขเอกสารอื่นใน DocumentRunnings (common/document-no.ts)
const RESERVED_DOCUMENT_PREFIXES = ['BK', 'R', 'F', 'I'];
const EXTERNAL_MODES = ['mock'];
// kbank = QR ของกสิกรผ่านระบบ Ewallet ของตลาด (ต้องตั้ง PAYMENT_GATEWAY_URL / PARTNER_ID / SECRET / CALLBACK_TOKEN)
const PAYMENT_MODES = ['mock', 'kbank'];
// token ใน URL แจ้งผลการจ่าย: Gateway ไม่มีลายเซ็น จึงต้องเดาไม่ได้
const MIN_CALLBACK_TOKEN_LENGTH = 32;
const CRM_MODES = ['mock', 'db'];
const API_PATH = '/api/v1';
const HTTPS = 'https://';

type EnvSource = Record<string, string | undefined>;
type NumberRule = { min: number; integer: boolean };

const POSITIVE_INTEGER: NumberRule = { min: 1, integer: true };
const NON_NEGATIVE_INTEGER: NumberRule = { min: 0, integer: true };

export function loadEnv(source: EnvSource = process.env) {
  const problems: string[] = [];
  // ค่าว่าง ("") ใน .env นับว่าไม่ได้ตั้ง
  const read = (name: string) => source[name] || undefined;

  const readNumber = (name: string, fallback: number, rule: NumberRule) => {
    const raw = read(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    const valid =
      Number.isFinite(value) &&
      value >= rule.min &&
      (!rule.integer || Number.isInteger(value));
    if (!valid) {
      problems.push(
        `${name} must be ${rule.integer ? 'an integer' : 'a number'} >= ${rule.min}`,
      );
    }
    return value;
  };

  const nodeEnv = read('NODE_ENV') ?? 'development';
  const isProduction = nodeEnv === 'production';
  // ของสำหรับทดสอบ: จำลองการชำระเงิน บัญชีทดสอบ CRM จำลอง และเอกสาร API
  // production ปิดทั้งหมด ยกเว้นเว็บเดโมที่ตั้ง DEMO_MODE=true (ห้ามตั้งบนระบบจริง)
  const demoMode = !isProduction || read('DEMO_MODE') === 'true';

  // origin ของ frontend ที่อนุญาตให้เรียก API (คั่นด้วย , ได้หลายค่า)
  const webOrigins = (read('WEB_ORIGIN') ?? DEFAULT_WEB_ORIGIN)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (webOrigins.includes(ANY_ORIGIN)) {
    // API ส่ง cookie ข้าม origin (credentials) จึงต้องระบุ origin ให้ชัด
    problems.push('WEB_ORIGIN must list explicit origins, not "*"');
  }

  const logLevel =
    read('LOG_LEVEL') ??
    (nodeEnv === 'test' ? TEST_LOG_LEVEL : DEFAULT_LOG_LEVEL);
  if (!LOG_LEVELS.includes(logLevel)) {
    problems.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);
  }

  // production ห้ามพึ่งค่าตั้งต้นของเครื่องนักพัฒนา
  if (isProduction) {
    for (const name of ['WEB_ORIGIN', 'DATABASE_URL', 'AUTH_SECRET']) {
      if (read(name) === undefined) {
        problems.push(`${name} is required in production`);
      }
    }
  }

  const authSecret = read('AUTH_SECRET') ?? DEV_AUTH_SECRET;
  if (authSecret.length < MIN_AUTH_SECRET_LENGTH) {
    problems.push(
      `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters`,
    );
  }

  // ตัวเชื่อมระบบภายนอก: ตอนนี้มีแค่ตัวจำลอง รอ spec จริงของ CRM และ Payment Gateway
  const readMode = (name: string, allowed: string[] = EXTERNAL_MODES) => {
    const mode = read(name) ?? 'mock';
    if (!allowed.includes(mode)) {
      problems.push(`${name} must be one of: ${allowed.join(', ')}`);
    }
    return mode;
  };

  const env = {
    nodeEnv,
    isProduction,
    demoMode,
    listenHost:
      read('LISTEN_HOST') ??
      (isProduction ? PRODUCTION_LISTEN_HOST : DEV_LISTEN_HOST),
    port: readNumber('PORT', DEFAULT_PORT, POSITIVE_INTEGER),
    webOrigins,
    // จำนวน reverse proxy หน้าแอป — ใช้หา IP จริงของ client สำหรับ rate limit และ log
    trustProxyHops: readNumber(
      'TRUST_PROXY_HOPS',
      DEFAULT_TRUST_PROXY_HOPS,
      NON_NEGATIVE_INTEGER,
    ),
    databaseUrl: read('DATABASE_URL'),
    logLevel,
    rateLimitWindowMs: readNumber(
      'RATE_LIMIT_WINDOW_MS',
      DEFAULT_RATE_LIMIT_WINDOW_MS,
      POSITIVE_INTEGER,
    ),
    rateLimitMax: readNumber(
      'RATE_LIMIT_MAX',
      DEFAULT_RATE_LIMIT_MAX,
      POSITIVE_INTEGER,
    ),
    // อัตราที่ใช้เมื่อยังไม่มีแถวใน rate_configs ที่มีผลบังคับ
    pricePerSlotRound: readNumber(
      'DEFAULT_PRICE_PER_SLOT_ROUND',
      DEFAULT_PRICE_PER_SLOT_ROUND,
      { min: 0, integer: false },
    ),
    authSecret,
    sessionTtlHours: readNumber(
      'SESSION_TTL_HOURS',
      DEFAULT_SESSION_TTL_HOURS,
      POSITIVE_INTEGER,
    ),
    // CRM: mock = ตัวจำลอง, db = อ่านฐานข้อมูล CRM ของตลาดตรง (อ่านอย่างเดียว, ต้องมี CRM_DATABASE_URL)
    crmMode: readMode('CRM_MODE', CRM_MODES),
    crmDatabaseUrl: read('CRM_DATABASE_URL'),
    paymentGatewayMode: readMode('PAYMENT_GATEWAY_MODE', PAYMENT_MODES),
    // ช่วงทดลองใช้: ให้กดยืนยันว่าชำระแล้วได้แม้ใช้ QR จริง (สแกนจ่ายจริงได้ตามปกติ) — ปิดก่อนเปิดใช้จริง
    paymentManualConfirm: read('PAYMENT_MANUAL_CONFIRM') === 'true',
    // GenQRPayment ของระบบ Ewallet — partnerId / partnerSecret ใส่ในไฟล์ env ของ server เท่านั้น ห้ามอยู่ในโค้ดหรือแชต
    paymentGatewayUrl: read('PAYMENT_GATEWAY_URL'),
    paymentPartnerId: read('PAYMENT_PARTNER_ID'),
    // partnerId ที่ callback ส่งมาเป็นรหัสของตลาดที่ธนาคาร (เช่น CRP...) ไม่ใช่รหัสที่เราใช้ขอ QR — ไม่ตั้ง = ใช้ PAYMENT_PARTNER_ID
    paymentCallbackPartnerId:
      read('PAYMENT_CALLBACK_PARTNER_ID') ?? read('PAYMENT_PARTNER_ID'),
    paymentPartnerSecret: read('PAYMENT_PARTNER_SECRET'),
    // ส่วนท้ายของ URL แจ้งผลที่ให้ผู้ดูแล Gateway: /api/v1/payments/gateway/callback/<token>
    paymentCallbackToken: read('PAYMENT_CALLBACK_TOKEN'),
    transactionPrefix: read('TRANSACTION_PREFIX') ?? DEFAULT_TRANSACTION_PREFIX,
    // อายุ QR ของการจอง: หมดแล้วปล่อยช่องจอดที่ถือไว้
    qrTtlMinutes: readNumber(
      'QR_TTL_MINUTES',
      DEFAULT_QR_TTL_MINUTES,
      POSITIVE_INTEGER,
    ),
    finePaymentDays: readNumber(
      'FINE_PAYMENT_DAYS',
      DEFAULT_FINE_PAYMENT_DAYS,
      POSITIVE_INTEGER,
    ),
    // ข้อ 4: แจ้งเตือนผู้ขอใช้บริการล่วงหน้าก่อนหมดเวลาจอด
    notifyBeforeMinutes: readNumber(
      'NOTIFY_BEFORE_MINUTES',
      DEFAULT_NOTIFY_BEFORE_MINUTES,
      POSITIVE_INTEGER,
    ),
    // งานตามเวลา (ยกเลิกอัตโนมัติ, แจ้งเตือน) — ปิดได้เมื่อรันหลาย instance แล้วให้ตัวเดียวทำ
    runJobs: (read('RUN_JOBS') ?? 'true') === 'true',
    // เข้าสู่ระบบด้วย LINE (ผู้ซื้อ) — ค่าจาก LINE Developers Console ของ channel ประเภท LINE Login
    // Channel secret ใส่ในไฟล์ env ของ server เท่านั้น ห้ามอยู่ในโค้ดหรือแชต
    lineLoginChannelId: read('LINE_LOGIN_CHANNEL_ID'),
    lineLoginChannelSecret: read('LINE_LOGIN_CHANNEL_SECRET'),
    // ต้องตรงกับ Callback URL ที่ลงทะเบียนใน channel ทุกตัวอักษร
    lineLoginCallbackUrl: read('LINE_LOGIN_CALLBACK_URL'),
    lineLoginMode: 'off' as 'off' | 'mock' | 'line',
    // แจ้งเตือนถึงเครื่อง (Web Push) — กุญแจ VAPID สร้างเองด้วย `npx web-push generate-vapid-keys`
    // ไม่ตั้ง = ปิด (ยังมีกระดิ่งในเว็บ); private key ใส่ในไฟล์ env ของ server เท่านั้น
    // เปลี่ยนกุญแจแล้วเครื่องที่สมัครไว้ใช้ไม่ได้ ผู้ใช้ต้องกดเปิดแจ้งเตือนใหม่
    vapidPublicKey: read('VAPID_PUBLIC_KEY'),
    vapidPrivateKey: read('VAPID_PRIVATE_KEY'),
    // ช่องทางติดต่อผู้ดูแลที่ push service ใช้เมื่อมีปัญหา (mailto: หรือ https:)
    vapidSubject: read('VAPID_SUBJECT'),
  };

  if (
    (env.vapidPublicKey || env.vapidPrivateKey) &&
    (!env.vapidPublicKey || !env.vapidPrivateKey || !env.vapidSubject)
  ) {
    problems.push(
      'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must be set together',
    );
  }

  // line = LINE จริง (ตั้ง Channel ID แล้ว); mock = ตัวจำลอง เฉพาะเครื่องที่ใช้ CRM จำลองและตั้ง LINE_LOGIN_MOCK=true
  // (ปิดไว้เป็นค่าเริ่มต้น: ยังไม่เปิดให้ใช้ LINE — ปุ่มบนหน้าเข้าสู่ระบบจะไม่แสดง)
  // (LINE จำลองรับ userId อะไรก็ได้ ถ้าต่อ CRM จริงจะปลอมเป็นลูกค้าจริงได้); ไม่ตั้ง = ปิด
  if (env.lineLoginChannelId) {
    env.lineLoginMode = 'line';
    if (!env.lineLoginChannelSecret || !env.lineLoginCallbackUrl) {
      problems.push(
        'LINE_LOGIN_CHANNEL_SECRET and LINE_LOGIN_CALLBACK_URL are required with LINE_LOGIN_CHANNEL_ID',
      );
    }
    if (isProduction && !env.lineLoginCallbackUrl?.startsWith(HTTPS)) {
      problems.push('LINE_LOGIN_CALLBACK_URL must use https in production');
    }
  } else if (
    env.crmMode === 'mock' &&
    env.demoMode &&
    read('LINE_LOGIN_MOCK') === 'true'
  ) {
    env.lineLoginMode = 'mock';
    env.lineLoginCallbackUrl ??= `http://${DEV_LISTEN_HOST}:${env.port}${API_PATH}/auth/line/callback`;
  }

  // CRM จำลองรับเบอร์เกือบทุกเบอร์ ใครก็เข้าสู่ระบบได้
  if (env.crmMode === 'mock' && !env.demoMode) {
    problems.push(
      'CRM_MODE must be db in production (mock accepts almost any phone; demo sites need DEMO_MODE=true)',
    );
  }
  if (env.crmMode === 'db' && !env.crmDatabaseUrl) {
    problems.push('CRM_DATABASE_URL is required when CRM_MODE=db');
  }

  if (env.paymentGatewayMode === 'kbank') {
    if (
      !env.paymentGatewayUrl ||
      !env.paymentPartnerId ||
      !env.paymentPartnerSecret
    ) {
      problems.push(
        'PAYMENT_GATEWAY_URL, PAYMENT_PARTNER_ID and PAYMENT_PARTNER_SECRET are required when PAYMENT_GATEWAY_MODE=kbank',
      );
    }
    // เครื่องพัฒนาชี้ไป Gateway จำลองบน http://localhost ได้
    if (
      isProduction &&
      env.paymentGatewayUrl &&
      !env.paymentGatewayUrl.startsWith(HTTPS)
    ) {
      problems.push('PAYMENT_GATEWAY_URL must use https in production');
    }
    if ((env.paymentCallbackToken ?? '').length < MIN_CALLBACK_TOKEN_LENGTH) {
      problems.push(
        `PAYMENT_CALLBACK_TOKEN must be at least ${MIN_CALLBACK_TOKEN_LENGTH} characters when PAYMENT_GATEWAY_MODE=kbank`,
      );
    }
  }

  // รันเลขใน DocumentRunnings ร่วมกับเลขเอกสารอื่น: ต้องเป็นตัวอักษรพิมพ์ใหญ่ และไม่ซ้ำ prefix ของใบจอง/รอบ/ค่าปรับ/ไฟล์นำเข้า
  if (
    !/^[A-Z]+$/.test(env.transactionPrefix) ||
    RESERVED_DOCUMENT_PREFIXES.includes(env.transactionPrefix)
  ) {
    problems.push(
      `TRANSACTION_PREFIX must be capital letters and not one of ${RESERVED_DOCUMENT_PREFIXES.join(', ')}`,
    );
  }
  if (env.transactionPrefix.length > MAX_TRANSACTION_PREFIX_LENGTH) {
    problems.push(
      `TRANSACTION_PREFIX must be at most ${MAX_TRANSACTION_PREFIX_LENGTH} characters`,
    );
  }

  if (problems.length > 0) {
    throw new Error(`Invalid environment:\n- ${problems.join('\n- ')}`);
  }
  return env;
}

export const env = loadEnv();
