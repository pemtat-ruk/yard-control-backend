import type { Prisma, PrismaClient } from '@prisma/client';

// แจ้งเตือนที่ส่งแล้ว (NotificationLog ตาม DDL ของ SA 25 พ.ย. 2569) — ที่เดียวที่แปลงชนิดแจ้งเตือนของระบบ
// เป็นคอลัมน์ของ SA: ชนิด = NotiID (แถวใน NotificationSetting), เรื่องที่แจ้ง = TransID + TransDetailID,
// ผู้รับ = PrimaryRecipientID, ส่งแล้ว/อ่านแล้ว = NotiStatus
export type NotificationType =
  | 'PARKING_EXPIRING' // ล่วงหน้าก่อนหมดเวลาจอด
  | 'PARKING_OVERTIME' // แจ้งเจ้าหน้าที่ตรวจสอบเมื่อหมดเวลา
  | 'PAYMENT_DUE'
  | 'BOOKING_CANCELLED'
  | 'FINE_ISSUED' // แจ้งลูกค้าเมื่อผู้ตรวจบันทึกค่าปรับ (ค่าปรับค้างชำระปิดสิทธิ์จอง ลูกค้าต้องรู้)
  | 'OVERTIME_WARNING' // ผู้ตรวจพบจอดเกินเวลาแล้วเลือก "แจ้งเตือน" — ลูกค้าย้ายรถก่อนโดนปรับ
  | 'PAYMENT_RECEIVED' // ชำระค่าจองสำเร็จ (callback อาจมาช้า ลูกค้าปิดหน้า QR ไปแล้ว)
  | 'PAYMENT_UNMATCHED'; // เงินเข้าแต่ระบบรับไม่ได้ (หลัง QR หมดเวลา / ยอดไม่ตรง) — ฝ่ายบริการลูกค้าต้องคืนเงินหรือจัดการ

// ชนิดของระบบ → NotiType ในตารางตั้งค่าแจ้งเตือน (ชื่อตามที่ SA ตั้งไว้ในตาราง)
const NOTI_TYPE_OF: Record<NotificationType, string> = {
  PARKING_EXPIRING: 'PARKING_END_CUSTOMER',
  PARKING_OVERTIME: 'PARKING_END_INSPECTOR',
  PAYMENT_DUE: 'PAYMENT_DUE',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  FINE_ISSUED: 'FINE_ISSUED',
  OVERTIME_WARNING: 'OVERTIME_WARNING',
  PAYMENT_RECEIVED: 'PAYMENT_SUCCESS',
  PAYMENT_UNMATCHED: 'PAYMENT_UNMATCHED',
};
export function notiTypeOf(type: NotificationType): string {
  return NOTI_TYPE_OF[type];
}

const TYPES = Object.keys(NOTI_TYPE_OF) as NotificationType[];

export function typeOfNotiType(notiType: string): NotificationType | null {
  return TYPES.find((type) => NOTI_TYPE_OF[type] === notiType) ?? null;
}

export const NOTI_SENT = 'SENT';
export const NOTI_READ = 'READ';

export type RecipientType = 'CUSTOMER' | 'EMPLOYEE';

export type NotificationDraft = {
  recipientType: RecipientType;
  recipientCode: string; // CusId หรือ EmpCode
  type: NotificationType;
  message: string;
  // เรื่องที่แจ้ง: เลขที่การจอง หรือเลขค่าปรับ
  transId: string;
  // รายการย่อยของเรื่อง: BookingDetailID (วันที่ใช้), PayScheduleID (งวด) หรือ Fine.ID — ใช้กันส่งซ้ำ
  transDetailId?: bigint | number | null;
};

type Client = PrismaClient | Prisma.TransactionClient;

// NotiID ของแต่ละชนิด (แถวแรกของชนิดนั้น — แถวตั้งค่าใหม่ที่เพิ่มทีหลังเป็นแค่การเปลี่ยนเวลาเตือน)
async function notiIds(client: Client): Promise<Map<NotificationType, bigint>> {
  const settings = await client.notificationSetting.findMany({
    where: { notiType: { in: Object.values(NOTI_TYPE_OF) } },
    select: { notiId: true, notiType: true },
    orderBy: { notiId: 'asc' },
  });
  const ids = new Map<NotificationType, bigint>();
  for (const setting of settings) {
    const type = typeOfNotiType(setting.notiType);
    if (type && !ids.has(type)) ids.set(type, setting.notiId);
  }
  return ids;
}

function toRow(
  draft: NotificationDraft,
  ids: Map<NotificationType, bigint>,
  now: Date,
): Prisma.NotificationLogCreateManyInput {
  const notiId = ids.get(draft.type);
  if (notiId === undefined) {
    // ไม่มีแถวตั้งค่าของชนิดนี้ = ฐานข้อมูลยังไม่ได้รัน migration/seed — บอกให้ชัดแทนบันทึกแบบไม่รู้ชนิด
    throw new Error(`NotificationSetting has no row for ${draft.type}`);
  }
  return {
    notiId,
    transId: draft.transId,
    transDetailId:
      draft.transDetailId === undefined || draft.transDetailId === null
        ? null
        : BigInt(draft.transDetailId),
    primaryRecipientId: draft.recipientCode,
    recipientType: draft.recipientType,
    notiDateTime: now,
    notiMessage: draft.message,
    notiStatus: NOTI_SENT,
  };
}

// คีย์กันส่งซ้ำ: ชนิด + เรื่อง + รายการย่อย + ผู้รับ
function keyOf(
  notiId: bigint | null,
  transId: string | null,
  transDetailId: bigint | null,
  recipient: string | null,
): string {
  return [
    notiId ?? '',
    transId ?? '',
    transDetailId ?? '',
    recipient ?? '',
  ].join('|');
}

export async function createNotification(
  client: Client,
  draft: NotificationDraft,
  now = new Date(),
): Promise<void> {
  await client.notificationLog.create({
    data: toRow(draft, await notiIds(client), now),
  });
}

// บันทึกเฉพาะที่ยังไม่เคยส่ง (งานตามเวลารันซ้ำทุกนาที) — คืนแถวที่บันทึกจริง
// SQL Server ไม่มี skipDuplicates จึงกรองก่อน; งานตามเวลารันเครื่องเดียว จึงไม่มีงานอื่นแทรกระหว่างกรองกับบันทึก
export async function createNotificationsOnce(
  client: Client,
  drafts: NotificationDraft[],
  now = new Date(),
): Promise<NotificationDraft[]> {
  if (drafts.length === 0) return [];
  const ids = await notiIds(client);
  const rows = drafts.map((draft) => ({ draft, row: toRow(draft, ids, now) }));
  const sent = await client.notificationLog.findMany({
    where: {
      notiId: { in: [...new Set(rows.map(({ row }) => row.notiId as bigint))] },
      transId: { in: [...new Set(drafts.map((draft) => draft.transId))] },
    },
    select: {
      notiId: true,
      transId: true,
      transDetailId: true,
      primaryRecipientId: true,
    },
  });
  const sentKeys = new Set(
    sent.map((row) =>
      keyOf(row.notiId, row.transId, row.transDetailId, row.primaryRecipientId),
    ),
  );
  const fresh = rows.filter(
    ({ row }) =>
      !sentKeys.has(
        keyOf(
          row.notiId as bigint,
          row.transId ?? null,
          (row.transDetailId as bigint | null) ?? null,
          row.primaryRecipientId ?? null,
        ),
      ),
  );
  if (fresh.length === 0) return [];
  await client.notificationLog.createMany({
    data: fresh.map(({ row }) => row),
  });
  return fresh.map(({ draft }) => draft);
}

// ปลายทางเมื่อแตะแจ้งเตือน: ค่าปรับ = Fine.ID ใน TransDetailID, อื่นๆ = เลขที่การจองใน TransID
// เงินเข้าแต่รับไม่ได้: ของค่าปรับมี Fine.ID ใน TransDetailID, ของการจองไม่มี (TransID = เลขที่การจอง)
export function targetOf(
  type: NotificationType | null,
  transId: string | null,
  transDetailId: bigint | null,
): { bookingNo: string | null; fineId: number | null } {
  if (
    type === 'FINE_ISSUED' ||
    (type === 'PAYMENT_UNMATCHED' && transDetailId !== null)
  ) {
    return {
      bookingNo: null,
      fineId: transDetailId === null ? null : Number(transDetailId),
    };
  }
  return { bookingNo: transId, fineId: null };
}
