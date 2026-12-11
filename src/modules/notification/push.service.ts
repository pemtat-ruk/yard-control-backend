import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Subscription } from 'rxjs';
import webpush from 'web-push';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { EventsService } from '../events/events.service.js';
import { NOTI_SENT, typeOfNotiType } from './notification-log.js';
import { pushSummary } from './push-message.js';

export type PushKeys = { endpoint: string; p256dh: string; auth: string };

// push service ลบ subscription ที่ผู้ใช้ยกเลิก/ล้างข้อมูลเบราว์เซอร์แล้ว → ลบของเราด้วย
const GONE = new Set([404, 410]);
// เก็บไว้ที่ push service ไม่เกิน 1 ชั่วโมงถ้าเครื่องปิดอยู่ (เรื่องเก่ากว่านั้นดูในกระดิ่งแทน)
const TTL_SECONDS = 60 * 60;
// เรื่องที่สร้างในรอบเดียวกัน (งานตามเวลา / นำเข้าไฟล์) — เก่ากว่านี้ถือว่าส่งไปแล้ว
const FRESH_MS = 2 * 60 * 1000;
const FRESH_MAX = 20;

const hashOf = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex');

// แจ้งเตือนถึงเครื่อง (Web Push): ส่งแจ้งเตือนใหม่ไปที่มือถือ/คอมของผู้รับ แม้ปิดเว็บอยู่
// ส่งไม่สำเร็จไม่กระทบงานหลัก (แจ้งเตือนยังอยู่ในกระดิ่ง)
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);
  private listening: Subscription | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  get enabled(): boolean {
    return Boolean(env.vapidPublicKey && env.vapidPrivateKey && env.vapidSubject);
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    webpush.setVapidDetails(
      env.vapidSubject ?? '',
      env.vapidPublicKey ?? '',
      env.vapidPrivateKey ?? '',
    );
    this.listening = this.events
      .notificationRecipients()
      .subscribe((userIds) => void this.sendLatest(userIds));
  }

  onModuleDestroy(): void {
    this.listening?.unsubscribe();
  }

  publicKey(): string | null {
    return this.enabled ? (env.vapidPublicKey ?? null) : null;
  }

  // เครื่องเดียวกันสมัครซ้ำ (เปิดเว็บใหม่) หรือเปลี่ยนคน login = ย้ายไปเป็นของผู้ใช้ปัจจุบัน
  async save(user: AuthUser, keys: PushKeys): Promise<void> {
    const endpointHash = hashOf(keys.endpoint);
    const data = {
      userId: user.id,
      endpoint: keys.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
    };
    await this.prisma.pushSubscription.upsert({
      where: { endpointHash },
      create: { ...data, endpointHash },
      update: data,
    });
  }

  // ลบได้เฉพาะเครื่องของตัวเอง
  async remove(user: AuthUser, endpoint: string): Promise<void> {
    await this.prisma.pushSubscription.deleteMany({
      where: { endpointHash: hashOf(endpoint), userId: user.id },
    });
  }

  private async sendLatest(userIds: string[]): Promise<void> {
    for (const userId of userIds) {
      try {
        await this.sendLatestTo(userId);
      } catch (error) {
        this.logger.error(`Push failed: ${(error as Error).message}`);
      }
    }
  }

  // ส่งเรื่องที่ยังไม่อ่านซึ่งเพิ่งสร้าง (ผู้สร้างแจ้งเตือนส่งแค่รายชื่อผู้รับ) — หลายเรื่องรวมเป็นข้อความสรุป
  private async sendLatestTo(userId: string): Promise<void> {
    const devices = await this.prisma.pushSubscription.findMany({
      where: { userId },
    });
    if (devices.length === 0) return;
    const rows = await this.prisma.notificationLog.findMany({
      where: {
        primaryRecipientId: userId,
        notiStatus: NOTI_SENT,
        notiDateTime: { gte: new Date(Date.now() - FRESH_MS) },
      },
      include: { setting: { select: { notiType: true } } },
      orderBy: { id: 'desc' },
      take: FRESH_MAX,
    });
    const message = pushSummary(
      rows.flatMap((row) => {
        const type = row.setting ? typeOfNotiType(row.setting.notiType) : null;
        return type
          ? [
              {
                id: Number(row.id),
                type,
                message: row.notiMessage ?? '',
                transId: row.transId,
                transDetailId: row.transDetailId,
              },
            ]
          : [];
      }),
    );
    if (!message) return;
    const payload = JSON.stringify(message);
    await Promise.all(
      devices.map(async (device) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: device.endpoint,
              keys: { p256dh: device.p256dh, auth: device.auth },
            },
            payload,
            { TTL: TTL_SECONDS, urgency: 'high' },
          );
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status && GONE.has(status)) {
            await this.prisma.pushSubscription.deleteMany({
              where: { id: device.id },
            });
            return;
          }
          this.logger.warn(`Push not delivered (${status ?? 'network'})`);
        }
      }),
    );
  }
}
