import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { loadPeople } from '../../common/people.js';
import { fromDbDate, toDbDate } from '../../common/service-date.js';
import { dbSlotLabel, SLOT_WITH_LOT } from '../yard/domain/slot-label.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type Client = PrismaService | Prisma.TransactionClient;

// ผู้บันทึกเมื่องานเบื้องหลังเป็นคนทำ (Data Dictionary: ParkingInspection.CreatedBy = SYSTEM)
export const SYSTEM_ACTOR = 'SYSTEM';

export type TransStatus = 'OCCUPIED' | 'OVERTIME' | 'AVAILABLE';
export type InspectionResult = 'AVAILABLE' | 'OCCUPIED' | 'OVERTIME';
export type InspectionAction = 'NO_ACTION' | 'WARNING' | 'FINE';

// การใช้ช่องหนึ่งครั้ง: ช่อง × การจอง × วันบริการ — แถวสถานะผูกกับ BookingDetail ของรอบสุดท้ายในวันนั้น
// (แถวเดียวกับที่ค่าปรับผูก: Fine.BookingDetailID)
export type SlotUse = {
  bookingNo: string;
  slotId: number;
  serviceDate: string;
};

// ประวัติงานตรวจทีละหน้า
const INSPECTION_PAGE_SIZE = 50;

export type InspectionView = {
  id: number;
  status: 'WAITING' | 'COMPLETED';
  result: InspectionResult | null;
  action: InspectionAction | null;
  remark: string | null;
  fineNo: string | null;
  slot: string; // P4-12
  bookingNo: string;
  serviceDate: string;
  customerName: string | null;
  notifiedAt: string;
  inspectedAt: string | null;
  inspector: string | null; // ชื่อผู้ตรวจที่บันทึกผลล่าสุด
  createdBy: string; // SYSTEM = ระบบสร้างงานเอง
};

type Detail = {
  bookingDetailId: bigint;
  parkingSlotId: bigint;
  roundId: bigint;
};

// สถานะช่องจอดตามการใช้งาน (ParkingSlotStatusTrans) + ประวัติ + งานตรวจหน้างาน (ParkingInspection)
// ไม่เก็บช่องว่าง: แถวเกิดเมื่อเริ่มใช้ (OCCUPIED) เปลี่ยนเป็น OVERTIME เมื่อถึงเวลาแจ้งผู้ตรวจ (พร้อมสร้างงานตรวจ WAITING)
// และเปลี่ยนเป็น AVAILABLE เมื่อผู้ตรวจยืนยันว่ารถออก — ทุกการเปลี่ยนเก็บประวัติหนึ่งแถว
@Injectable()
export class SlotStatusTransService {
  private statusIds: Map<string, bigint> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  // รหัสสถานะจากตาราง Master (ParkingSlotStatus) — โหลดครั้งเดียว
  private async statusId(code: TransStatus): Promise<bigint> {
    if (!this.statusIds) {
      const rows = await this.prisma.parkingSlotStatus.findMany({
        select: { id: true, statusCode: true },
      });
      this.statusIds = new Map(rows.map((row) => [row.statusCode, row.id]));
    }
    const id = this.statusIds.get(code);
    if (id === undefined)
      throw new Error(`ParkingSlotStatus ${code} is missing`);
    return id;
  }

  // BookingDetail ของรอบสุดท้ายในวันนั้นต่อช่อง (การจองหลายรอบติดกันมีหลายแถว)
  async lastDetails(
    client: Client,
    bookingNo: string,
    serviceDate: string,
    slotIds: number[],
  ): Promise<Map<number, Detail>> {
    const rows = await client.bookingDetail.findMany({
      where: {
        bookingNo,
        usageDate: toDbDate(serviceDate),
        parkingSlotId: { in: slotIds },
      },
      select: {
        bookingDetailId: true,
        parkingSlotId: true,
        roundId: true,
        round: { select: { roundSequence: true } },
      },
    });
    const last = new Map<number, (typeof rows)[number]>();
    for (const row of rows) {
      const slot = Number(row.parkingSlotId);
      const current = last.get(slot);
      if (!current || row.round.roundSequence > current.round.roundSequence)
        last.set(slot, row);
    }
    return new Map([...last].map(([slot, row]) => [slot, row]));
  }

  // เริ่มใช้งาน: สร้างแถว OCCUPIED ให้การใช้ที่ยังไม่มีแถว (รันซ้ำทุกนาทีได้ — มีแล้วข้าม)
  async markOccupied(details: Detail[], startedAt: Date): Promise<number> {
    if (details.length === 0) return 0;
    const existing = await this.prisma.parkingSlotStatusTrans.findMany({
      where: {
        bookingDetailId: {
          in: details.map((detail) => detail.bookingDetailId),
        },
      },
      select: { bookingDetailId: true },
    });
    const has = new Set(existing.map((row) => row.bookingDetailId));
    const fresh = details.filter((detail) => !has.has(detail.bookingDetailId));
    if (fresh.length === 0) return 0;
    const occupied = await this.statusId('OCCUPIED');
    await this.prisma.parkingSlotStatusTrans.createMany({
      data: fresh.map((detail) => ({
        parkingSlotId: detail.parkingSlotId,
        roundId: detail.roundId,
        bookingDetailId: detail.bookingDetailId,
        slotStatusId: occupied,
        statusStartDateTime: startedAt,
        createdBy: SYSTEM_ACTOR,
      })),
    });
    return fresh.length;
  }

  // ถึงเวลาแจ้งผู้ตรวจ: สถานะเป็น OVERTIME (+ ประวัติ) และสร้างงานตรวจ WAITING — ทั้งหมดใน transaction เดียว
  // มีงานตรวจของรายการนี้แล้ว = ข้าม (1 รายการสถานะมีงานตรวจได้งานเดียว) คืน true เมื่อสร้างใหม่
  async markOvertime(
    detail: Detail,
    usage: { startedAt: Date; endedAt: Date },
    now: Date,
    actor: string = SYSTEM_ACTOR,
  ): Promise<boolean> {
    const [occupied, overtime] = await Promise.all([
      this.statusId('OCCUPIED'),
      this.statusId('OVERTIME'),
    ]);
    return this.prisma.$transaction(async (tx) => {
      const trans = await this.ensureTrans(
        tx,
        detail,
        occupied,
        usage.startedAt,
        actor,
      );
      const inspection = await tx.parkingInspection.findUnique({
        where: { slotStatusTransId: trans.slotStatusTransId },
        select: { id: true },
      });
      if (inspection) return false;
      if (trans.slotStatusId !== overtime) {
        await this.changeStatus(
          tx,
          trans,
          overtime,
          usage.endedAt,
          actor,
          null,
        );
      }
      await tx.parkingInspection.create({
        data: {
          slotStatusTransId: trans.slotStatusTransId,
          notificationDateTime: now,
          createdBy: actor,
        },
      });
      return true;
    });
  }

  // ผู้ตรวจบันทึกผล: ปิดงานตรวจ (สร้างให้ก่อนถ้างานเบื้องหลังยังไม่ทันสร้าง) และปรับสถานะช่องตามผล
  // รถออกแล้ว → AVAILABLE; จอดเกินจริงแต่ยังไม่ปรับ → เก็บผลไว้ งานยังรอการดำเนินการ (WAITING)
  async recordResult(
    tx: Prisma.TransactionClient,
    use: SlotUse,
    result: InspectionResult,
    action: InspectionAction | null,
    actor: string,
    now: Date,
    extra: { fineNo?: string; remark?: string } = {},
  ): Promise<void> {
    const detail = (
      await this.lastDetails(tx, use.bookingNo, use.serviceDate, [use.slotId])
    ).get(use.slotId);
    if (!detail) return;
    const [occupied, overtime, available] = await Promise.all([
      this.statusId('OCCUPIED'),
      this.statusId('OVERTIME'),
      this.statusId('AVAILABLE'),
    ]);
    // ผู้ตรวจบันทึกได้เฉพาะช่องที่หมดเวลา: งานเบื้องหลังยังไม่ทันสร้างแถว = สร้างเป็น OVERTIME เลย
    // (ประวัติจึงเป็น หมดเวลา → ว่าง ไม่ใช่ ไม่ว่าง → ว่าง)
    const trans = await this.ensureTrans(tx, detail, overtime, now, actor);
    const inspection = await tx.parkingInspection.upsert({
      where: { slotStatusTransId: trans.slotStatusTransId },
      create: {
        slotStatusTransId: trans.slotStatusTransId,
        notificationDateTime: now,
        createdBy: actor,
      },
      update: {},
      select: { id: true },
    });
    const completed = action !== null;
    await tx.parkingInspection.update({
      where: { id: inspection.id },
      data: {
        inspectionResult: result,
        inspectionAction: action,
        inspectionStatus: completed ? 'COMPLETED' : 'WAITING',
        inspectedDateTime: now,
        fineNo: extra.fineNo ?? undefined,
        remark: extra.remark ?? null,
        updateBy: actor,
        updateDate: now,
      },
    });
    const target =
      result === 'OVERTIME'
        ? overtime
        : result === 'AVAILABLE'
          ? available
          : occupied;
    if (trans.slotStatusId !== target)
      await this.changeStatus(
        tx,
        trans,
        target,
        now,
        actor,
        extra.remark ?? null,
      );
  }

  // ประวัติงานตรวจหน้างาน ใหม่สุดก่อน ทีละหน้า (before = id ของรายการสุดท้ายที่มี)
  // status: WAITING = รอตรวจ / COMPLETED = ตรวจแล้ว; ไม่ส่ง = ทั้งหมด
  async listInspections(query: {
    status?: 'WAITING' | 'COMPLETED';
    before?: number;
  }): Promise<InspectionView[]> {
    const rows = await this.prisma.parkingInspection.findMany({
      where: {
        AND: [
          query.status ? { inspectionStatus: query.status } : {},
          query.before ? { id: { lt: BigInt(query.before) } } : {},
        ],
      },
      orderBy: { id: 'desc' },
      take: INSPECTION_PAGE_SIZE,
      include: {
        trans: {
          select: {
            slot: { select: SLOT_WITH_LOT },
            detail: {
              select: {
                bookingNo: true,
                usageDate: true,
                booking: {
                  select: {
                    customer: { select: { firstName: true, lastName: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const people = await loadPeople(
      this.prisma,
      rows.map((row) => row.updateBy),
    );
    return rows.map((row) => {
      const customer = row.trans.detail.booking.customer;
      return {
        id: Number(row.id),
        status: row.inspectionStatus as InspectionView['status'],
        result: row.inspectionResult as InspectionResult | null,
        action: row.inspectionAction as InspectionAction | null,
        remark: row.remark,
        fineNo: row.fineNo,
        slot: dbSlotLabel(row.trans.slot),
        bookingNo: row.trans.detail.bookingNo,
        serviceDate: fromDbDate(row.trans.detail.usageDate),
        customerName:
          [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
          null,
        notifiedAt: row.notificationDateTime.toISOString(),
        inspectedAt: row.inspectedDateTime?.toISOString() ?? null,
        inspector: row.updateBy
          ? (people.get(row.updateBy)?.name ?? row.updateBy)
          : null,
        createdBy: row.createdBy,
      };
    });
  }

  // เลิกทำ "รถออกแล้ว": งานตรวจกลับเป็นรอตรวจ สถานะช่องกลับเป็น OVERTIME
  async reopen(
    tx: Prisma.TransactionClient,
    use: SlotUse,
    actor: string,
    now: Date,
  ): Promise<void> {
    const detail = (
      await this.lastDetails(tx, use.bookingNo, use.serviceDate, [use.slotId])
    ).get(use.slotId);
    if (!detail) return;
    const trans = await tx.parkingSlotStatusTrans.findUnique({
      where: { bookingDetailId: detail.bookingDetailId },
    });
    if (!trans) return;
    await tx.parkingInspection.updateMany({
      where: { slotStatusTransId: trans.slotStatusTransId },
      data: {
        inspectionResult: null,
        inspectionAction: null,
        inspectedDateTime: null,
        remark: null,
        inspectionStatus: 'WAITING',
        updateBy: actor,
        updateDate: now,
      },
    });
    const overtime = await this.statusId('OVERTIME');
    if (trans.slotStatusId !== overtime)
      await this.changeStatus(tx, trans, overtime, now, actor, null);
  }

  private async ensureTrans(
    tx: Prisma.TransactionClient,
    detail: Detail,
    statusId: bigint,
    startedAt: Date,
    actor: string,
  ) {
    const found = await tx.parkingSlotStatusTrans.findUnique({
      where: { bookingDetailId: detail.bookingDetailId },
    });
    if (found) return found;
    return tx.parkingSlotStatusTrans.create({
      data: {
        parkingSlotId: detail.parkingSlotId,
        roundId: detail.roundId,
        bookingDetailId: detail.bookingDetailId,
        slotStatusId: statusId,
        statusStartDateTime: startedAt,
        createdBy: actor,
      },
    });
  }

  // เปลี่ยนสถานะ 1 ครั้ง = ประวัติ 1 แถว (สถานะเดิมเริ่มเมื่อไร จบเมื่อไร)
  private async changeStatus(
    tx: Prisma.TransactionClient,
    trans: {
      slotStatusTransId: bigint;
      parkingSlotId: bigint;
      roundId: bigint;
      bookingDetailId: bigint;
      slotStatusId: bigint;
      statusStartDateTime: Date;
    },
    newStatusId: bigint,
    at: Date,
    actor: string,
    remark: string | null,
  ): Promise<void> {
    await tx.parkingSlotStatusTransHistory.create({
      data: {
        slotStatusTransId: trans.slotStatusTransId,
        parkingSlotId: trans.parkingSlotId,
        roundId: trans.roundId,
        bookingDetailId: trans.bookingDetailId,
        oldSlotStatusId: trans.slotStatusId,
        newSlotStatusId: newStatusId,
        statusStartDateTime: trans.statusStartDateTime,
        statusEndDateTime: at,
        remark,
        createdBy: actor,
      },
    });
    await tx.parkingSlotStatusTrans.update({
      where: { slotStatusTransId: trans.slotStatusTransId },
      data: { slotStatusId: newStatusId, statusStartDateTime: at, remark },
    });
  }
}
