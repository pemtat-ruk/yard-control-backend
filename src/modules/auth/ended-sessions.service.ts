import { Injectable, type OnModuleInit } from '@nestjs/common';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService, parseAuditDetail } from '../audit/audit.service.js';
import { parseSubject } from './domain/customer.js';
import type { Session } from './domain/session-token.js';

const MS_PER_HOUR = 60 * 60 * 1000;
const LOGOUT_ACTION = 'LOGOUT';
// เวลาในฐานข้อมูลอาจเป็น UTC หรือเวลาไทย (ต่างกัน 7 ชั่วโมง) จึงอ่านย้อนหลังเผื่อไว้ 1 วัน
const CLOCK_MARGIN_MS = 24 * MS_PER_HOUR;

// session ที่ออกจากระบบแล้ว: cookie ที่ถูกคัดลอกไปก่อนหน้าต้องใช้ไม่ได้ (session เป็น token ที่เซ็นไว้ ลบที่ server ไม่ได้)
// เก็บในหน่วยความจำเพราะตรวจทุกคำขอ และอ่านคืนจาก AuditLog ตอนเริ่มแอป
// รันหลาย instance ต้องย้ายไปที่เก็บกลาง (เช่นเดียวกับ rate limit และ EventsService)
@Injectable()
export class EndedSessions implements OnModuleInit {
  // รหัส session → เวลาที่ token หมดอายุเอง (หลังจากนั้นไม่ต้องจำ)
  private readonly expiries = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(now: Date = new Date()): Promise<void> {
    const keepMs = env.sessionTtlHours * MS_PER_HOUR + CLOCK_MARGIN_MS;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        actionType: LOGOUT_ACTION,
        createdDate: { gte: new Date(now.getTime() - keepMs) },
      },
      select: { newValue: true },
    });
    for (const { newValue } of rows) {
      const detail = parseAuditDetail(newValue);
      if (
        detail &&
        typeof detail === 'object' &&
        'sessionId' in detail &&
        typeof detail.sessionId === 'string'
      ) {
        this.expiries.set(detail.sessionId, now.getTime() + keepMs);
      }
    }
  }

  has(sessionId: string): boolean {
    return this.expiries.has(sessionId);
  }

  async end(session: Session, now: Date = new Date()): Promise<void> {
    if (this.has(session.id)) return;
    for (const [id, expiresAt] of this.expiries) {
      if (expiresAt <= now.getTime()) this.expiries.delete(id);
    }
    // ปิดก่อนบันทึก: ฐานข้อมูลมีปัญหาก็ยังใช้ session นี้ต่อไม่ได้
    this.expiries.set(session.id, session.expiresAt);
    const userId = parseSubject(session.subject)?.code;
    await this.audit.record({
      actor: userId ?? null,
      action: LOGOUT_ACTION,
      entity: 'user',
      entityId: userId,
      // รหัส session ไม่ใช่ token — ใช้เข้าสู่ระบบไม่ได้
      detail: { sessionId: session.id },
    });
  }
}
