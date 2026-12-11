import { Injectable } from '@nestjs/common';
import { todayInBangkok } from '../../common/service-date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CrmClient, type CrmLookup } from '../crm/crm.client.js';
import { LayoutService } from '../layout/layout.service.js';
import { loadActiveSlots, loadClosures } from '../yard/yard-store.js';
import {
  labelCustomers,
  type TemplateCustomer,
} from './domain/import-customers.js';
import { listRounds } from './domain/rounds.js';

// ข้อมูลในแบบฟอร์มนำเข้า Excel ทุกรายการที่ให้เลือก
export type ImportForm = {
  extractedAt: string; // เวลาที่ดึงรายชื่อจาก CRM
  customers: TemplateCustomer[];
  lots: { id: number; name: string; slots: string[] }[];
  // ตารางรอบของวันนี้และที่ตั้งไว้ล่วงหน้า เรียงตามวันเริ่มใช้
  roundSets: {
    effectiveFrom: string;
    rounds: { index: number; label: string }[];
  }[];
};

const FAR_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

@Injectable()
export class ImportFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly layout: LayoutService,
    private readonly audit: AuditService,
    private readonly crm: CrmClient,
  ) {}

  // ไฟล์มีชื่อ เบอร์ และเลขบัตร จึงบันทึกว่าใครดาวน์โหลดเมื่อไร กี่คน (PDPA)
  async get(
    user: AuthUser,
    userType: CrmLookup['userType'],
    now: Date = new Date(),
  ): Promise<ImportForm> {
    const [{ customers, extractedAt }, lots, catalog] = await Promise.all([
      this.customers(userType),
      this.lots(now),
      this.layout.catalog(),
    ]);
    await this.audit.record({
      actor: user.id,
      action: 'IMPORT_TEMPLATE_EXPORT',
      entity: 'customer',
      detail: { userType, count: customers.length },
    });
    return {
      extractedAt: extractedAt.toISOString(),
      customers,
      lots,
      roundSets: catalog
        .schedulesFrom(todayInBangkok(now))
        .map(({ effectiveFrom, schedule }) => ({
          effectiveFrom,
          rounds: listRounds(schedule),
        })),
    };
  }

  // ทุกคนที่ลงทะเบียนใน CRM ยกเว้นบัญชีที่ปิดใน YCS (อ่าน CRM อย่างเดียว)
  private async customers(userType: CrmLookup['userType']) {
    const [list, inactive] = await Promise.all([
      this.crm.listCustomers(userType),
      this.prisma.cRMCustomer.findMany({
        where: { isActive: false },
        select: { telephone: true },
      }),
    ]);
    const closed = new Set(inactive.map((customer) => customer.telephone));
    return {
      extractedAt: list.extractedAt,
      customers: labelCustomers(
        list.customers.filter((customer) => !closed.has(customer.phone)),
      ),
    };
  }

  // ช่องที่อยู่ในผังวันนี้หรือผังที่ตั้งไว้ล่วงหน้า ไม่รวมช่องที่ปิดโดยไม่มีกำหนดเปิด
  // (ช่องที่จะเปิดก่อนวันที่จองยังเลือกได้ — ตรวจตามวันที่จองจริงอีกครั้งตอนนำเข้า)
  private async lots(now: Date): Promise<ImportForm['lots']> {
    const [slots, layoutIndex] = await Promise.all([
      loadActiveSlots(this.prisma),
      this.layout.layoutIndex(),
    ]);
    const isClosed = await loadClosures(this.prisma, slots, now);
    const today = todayInBangkok(now);
    const later = new Date(now.getTime() + FAR_AHEAD_MS);
    const lots = new Map<number, ImportForm['lots'][number]>();
    for (const slot of slots) {
      const usable =
        layoutIndex.slotIdsFrom(slot.lotId, today).has(slot.id) &&
        [now, later].some(
          (time) => !isClosed(slot, { startsAt: time, endsAt: time }),
        );
      if (!usable) continue;
      const lot = lots.get(slot.lotId) ?? {
        id: slot.lotId,
        name: slot.lot.name,
        slots: [],
      };
      lot.slots.push(slot.code);
      lots.set(slot.lotId, lot);
    }
    return [...lots.values()];
  }
}
