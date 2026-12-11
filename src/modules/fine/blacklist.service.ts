import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { loadPeople } from '../../common/people.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import { dbSlotLabel, SLOT_WITH_LOT } from '../yard/domain/slot-label.js';
import { BLOCKING_FINE, OPEN_FINE } from './blocking-fine.js';
import {
  groupBlacklist,
  type BlacklistEntry,
  type FineOfCustomer,
} from './domain/blacklist.js';
import type {
  BlacklistTargetDto,
  ReleaseBlacklistDto,
} from './dto/blacklist.dto.js';

// ปิดชั่วคราว: เอกสาร SA มีแค่สิทธิ์ "อนุมัติรายการ Blacklist" ไม่ได้บอกว่าอนุมัติแล้วจองก่อนชำระได้
// และ Workflow ข้อ 3.1 / 6 ให้ชำระก่อนจึงจองได้ — [รอ SA] ถ้าให้ใช้: เปลี่ยนเป็น true, RELEASE_ENABLED ใน blacklist-screen.tsx
// และเอา hidden ของเมนูใน lib/routes.ts ออก (ปิดสิทธิ์จองอีกครั้งยังใช้ได้ เพราะไม่ได้ให้จองเพิ่ม)
export const BLACKLIST_RELEASE_ENABLED: boolean = false;

// ลูกค้าที่ถูกปิดสิทธิ์จองเพราะค้างค่าปรับ และการอนุมัติยกเลิก
// SA ไม่มีตาราง Blacklist แยก — ผลอนุมัติเก็บใน Fine (Reason / ApprovedBy / ApprovedDate)
@Injectable()
export class BlacklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<BlacklistEntry[]> {
    const fines = await this.prisma.fine.findMany({
      where: OPEN_FINE,
      include: {
        detail: { select: { slot: { select: SLOT_WITH_LOT } } },
        booking: {
          select: {
            customer: {
              select: {
                cusId: true,
                cusType: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
      orderBy: { id: 'desc' },
    });
    const people = await loadPeople(
      this.prisma,
      fines.map((fine) => fine.approvedBy),
    );
    return groupBlacklist(
      fines.flatMap((fine): FineOfCustomer[] => {
        const customer = fine.booking?.customer;
        if (!customer) return [];
        const approver = fine.approvedBy ?? '';
        return [
          {
            customer: {
              customerId: customer.cusId,
              customerName: customerName(customer),
              customerType: userTypeOf(customer.cusType),
            },
            fine: {
              id: Number(fine.id),
              fineNo: fine.fineNo,
              bookingNo: fine.bookingNo,
              slot: dbSlotLabel(fine.detail.slot),
              amount: Number(fine.amount),
              createdAt: fine.createdDate.toISOString(),
              release: fine.approvedDate && {
                by: people.get(approver)?.name.trim() ?? approver,
                at: fine.approvedDate.toISOString(),
                reason: fine.reason ?? '',
              },
            },
          },
        ];
      }),
    );
  }

  // อนุมัติให้จองได้ทั้งที่ยังไม่ชำระ (ค่าปรับยังต้องชำระเหมือนเดิม)
  async release(
    actor: AuthUser,
    dto: ReleaseBlacklistDto,
    now: Date = new Date(),
  ): Promise<BlacklistEntry[]> {
    if (!BLACKLIST_RELEASE_ENABLED) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'BLACKLIST_RELEASE_OFF',
        'Approving blacklist releases is turned off',
      );
    }
    return this.change(actor, dto, 'BLACKLIST_RELEASE', BLOCKING_FINE, {
      reason: dto.reason,
      approvedBy: actor.id,
      approvedDate: now,
      updatedBy: actor.id,
      updatedDate: now,
    });
  }

  // ปิดสิทธิ์จองอีกครั้ง (อนุมัติผิดคน) — เหตุผลและผู้อนุมัติเดิมดูได้จากประวัติการใช้งาน
  block(
    actor: AuthUser,
    dto: BlacklistTargetDto,
    now: Date = new Date(),
  ): Promise<BlacklistEntry[]> {
    const released = { ...OPEN_FINE, approvedDate: { not: null } };
    return this.change(actor, dto, 'BLACKLIST_BLOCK', released, {
      reason: null,
      approvedBy: null,
      approvedDate: null,
      updatedBy: actor.id,
      updatedDate: now,
    });
  }

  // เปลี่ยนเฉพาะใบที่ผู้อนุมัติเห็น และต้องยังอยู่ในสถานะเดิมครบทุกใบ
  // (เพิ่งชำระหรือมีคนอนุมัติไปแล้ว = ไม่เปลี่ยนอะไรเลย ให้โหลดรายการใหม่)
  private async change(
    actor: AuthUser,
    dto: BlacklistTargetDto,
    action: 'BLACKLIST_RELEASE' | 'BLACKLIST_BLOCK',
    from: Prisma.FineWhereInput,
    data: Prisma.FineUpdateManyMutationInput,
  ): Promise<BlacklistEntry[]> {
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.fine.updateMany({
        where: {
          AND: [
            from,
            {
              id: { in: dto.fineIds },
              booking: { bookingCusId: dto.customerId },
            },
          ],
        },
        data,
      });
      if (changed.count !== dto.fineIds.length) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'BLACKLIST_CHANGED',
          'The fines changed after this page was loaded; reload and try again',
        );
      }
    });
    await this.audit.record({
      actor: actor.id,
      action,
      entity: 'blacklist',
      entityId: dto.customerId,
      detail: {
        fineIds: dto.fineIds,
        ...(typeof data.reason === 'string' ? { reason: data.reason } : {}),
      },
    });
    return this.list();
  }
}
