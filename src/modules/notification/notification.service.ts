import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  NOTI_READ,
  NOTI_SENT,
  targetOf,
  typeOfNotiType,
  type NotificationType,
} from './notification-log.js';

export type { NotificationType } from './notification-log.js';

export type NotificationView = {
  id: number;
  // หน้าเว็บแปล type เป็นข้อความตามภาษาของผู้ใช้; detail คือเลขที่การจองและช่องจอด
  type: NotificationType;
  detail: string;
  read: boolean;
  createdAt: string;
  // ปลายทางเมื่อแตะแจ้งเตือน: ใบจอง หรือค่าปรับ (ไม่มี = ไม่มีหน้าเฉพาะ)
  bookingNo: string | null;
  fineId: number | null;
};

export type NotificationList = {
  unreadCount: number;
  items: NotificationView[];
};

const LIST_LIMIT = 30;

function recipientOf(user: AuthUser) {
  return {
    recipientType: user.type === 'EMPLOYEE' ? 'EMPLOYEE' : 'CUSTOMER',
    primaryRecipientId: user.id,
  };
}

// [ถาม ข้อ 5] ตอนนี้แจ้งเตือนในเว็บอย่างเดียว รอคำตอบเรื่องช่องทางภายนอก (SMS / LINE)
@Injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser): Promise<NotificationList> {
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notificationLog.findMany({
        where: recipientOf(user),
        include: { setting: { select: { notiType: true } } },
        orderBy: { id: 'desc' },
        take: LIST_LIMIT,
      }),
      this.prisma.notificationLog.count({
        where: { ...recipientOf(user), notiStatus: NOTI_SENT },
      }),
    ]);
    const items = rows.flatMap((row): NotificationView[] => {
      const type = row.setting ? typeOfNotiType(row.setting.notiType) : null;
      // แถวที่ไม่รู้ชนิด (เพิ่มจากที่อื่นในฐานข้อมูล) หน้าเว็บแปลไม่ได้ — ข้าม
      if (!type) return [];
      return [
        {
          id: Number(row.id),
          type,
          detail: row.notiMessage ?? '',
          read: row.notiStatus === NOTI_READ,
          createdAt: (
            row.notiDateTime ??
            row.createdDate ??
            new Date(0)
          ).toISOString(),
          ...targetOf(type, row.transId, row.transDetailId),
        },
      ];
    });
    return { unreadCount, items };
  }

  async markAllRead(user: AuthUser): Promise<void> {
    await this.prisma.notificationLog.updateMany({
      where: { ...recipientOf(user), notiStatus: NOTI_SENT },
      data: { notiStatus: NOTI_READ },
    });
  }
}
