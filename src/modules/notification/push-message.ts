import { targetOf, type NotificationType } from './notification-log.js';

// กติกาของแจ้งเตือนถึงเครื่อง (Web Push) — ไม่เรียกเครือข่าย ทดสอบได้ครบ

// server ส่งข้อความไปที่ endpoint ที่เบราว์เซอร์ให้มา — รับเฉพาะ push service ของเบราว์เซอร์หลัก
// (กันคนส่ง URL อื่นมาให้ server ยิงแทน = SSRF)
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Android, Edge บน Android
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari, iPhone ที่ติดตั้งเป็นแอป
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge บน Windows
];
export const ENDPOINT_MAX = 1000;

export function isPushEndpoint(value: string): boolean {
  if (value.length > ENDPOINT_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    PUSH_HOSTS.some((host) => host.test(url.hostname))
  );
}

// หัวข้อเป็นภาษาไทย (แจ้งเตือนส่งตอนผู้ใช้ไม่ได้เปิดเว็บ server ไม่รู้ภาษาที่เลือกในเครื่อง) — ตรงกับกระดิ่งในเว็บ
const TITLE: Record<NotificationType, string> = {
  PARKING_EXPIRING: 'ใกล้หมดเวลาจอด',
  PARKING_OVERTIME: 'ช่องจอดหมดเวลา',
  PAYMENT_DUE: 'ถึงกำหนดชำระเงิน',
  BOOKING_CANCELLED: 'การจองถูกยกเลิกอัตโนมัติ',
  FINE_ISSUED: 'ถูกบันทึกค่าปรับจอดเกินเวลา',
  OVERTIME_WARNING: 'จอดเกินเวลา กรุณาย้ายรถ',
  PAYMENT_RECEIVED: 'ชำระเงินสำเร็จ ตั๋วพร้อมแล้ว',
  PAYMENT_UNMATCHED: 'เงินเข้าแต่ยังไม่ได้ใช้กับรายการ',
};

const LANG_PATH = '/th';

export type PushMessage = {
  title: string;
  body: string;
  // หน้าที่เปิดเมื่อแตะ (path ภายในเว็บเท่านั้น)
  url: string;
  // แจ้งเตือนเดียวกันจากกระดิ่งในเว็บและจาก push แทนที่กัน ไม่ขึ้นซ้ำ
  tag: string;
};

export type PushRow = {
  id: number;
  type: NotificationType;
  message: string;
  transId: string | null;
  transDetailId: bigint | null;
};

// หลายเรื่องมาพร้อมกัน (เช่น 2 การจองใกล้หมดเวลารอบเดียวกัน) = ข้อความสรุปข้อความเดียว ไม่เด้งรัว
// เหมือนกระดิ่งในเว็บ: หัวข้อบอกจำนวน เนื้อหาเป็นชนิดของแต่ละเรื่อง แตะแล้วไปเรื่องล่าสุด
// rows เรียงใหม่ → เก่า
export function pushSummary(rows: PushRow[]): PushMessage | null {
  const [latest] = rows;
  if (!latest) return null;
  const single = pushMessage(latest);
  if (rows.length === 1) return single;
  return {
    ...single,
    title: `การแจ้งเตือนใหม่ ${rows.length} รายการ`,
    body: rows.map((row) => TITLE[row.type]).join(' · '),
  };
}

export function pushMessage(row: PushRow): PushMessage {
  const target = targetOf(row.type, row.transId, row.transDetailId);
  const path =
    target.fineId !== null
      ? `/fines?id=${target.fineId}`
      : row.type === 'PARKING_OVERTIME'
        ? '/inspect'
        : target.bookingNo
          ? `/bookings/detail?id=${encodeURIComponent(target.bookingNo)}`
          : '';
  return {
    title: TITLE[row.type],
    body: row.message,
    url: `${LANG_PATH}${path}`,
    tag: `ycs-noti-${row.id}`,
  };
}
