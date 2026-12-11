import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import {
  fromDbDate,
  toDbDate,
  todayInBangkok,
} from '../../common/service-date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  DEFAULT_SCHEDULE,
  sameSchedule,
  type RoundSchedule,
} from '../booking/domain/rounds.js';
import { parseStoredLayout } from '../yard/domain/layout-input.js';
import { layoutOf } from '../yard/domain/lot-layouts.js';
import { compareSlotLabels } from '../yard/domain/slot-label.js';
import { layoutSnapshot } from './domain/layout-slots.js';
import { scheduleOfRows } from './domain/round-set.js';

// ชุดรอบใน BookingRound (RoundNo เดียวกัน = ชุดเดียวกัน) มีผลตั้งแต่ EffectiveDate
export type RoundSet = {
  roundNo: string;
  effectiveFrom: string;
  schedule: RoundSchedule;
  // RoundID ตามลำดับรอบในวัน (index 0 = รอบแรก)
  roundIds: bigint[];
  createdAt: Date | null;
};

export type ScheduleChange = { effectiveFrom: string; schedule: RoundSchedule };

// เวอร์ชันผังของลาน (แบบ SA): ช่องในผัง (ParkingLayoutSlot) และราคา ที่มีผลตั้งแต่ EffectiveDate
export type LayoutVersion = {
  id: bigint;
  lotId: number;
  effectiveFrom: string;
  rate: number | null;
  createdAt: Date | null;
};

// ผังของเวอร์ชันหนึ่ง: รูปผังที่วาด + ช่อง (รหัสช่อง → ParkingSlotID)
type VersionContent = {
  layoutJson: string | null;
  slotIds: Map<string, bigint>;
};

// ผังและช่องของทุกเวอร์ชัน โหลดครั้งเดียวต่อคำขอ แล้วเลือกตามวันในหน่วยความจำ
type IndexedVersion = {
  effectiveFrom: string;
  layoutJson: string | null;
  slotIds: Set<number>;
};

export class LayoutIndex {
  constructor(private readonly versionsByLot: Map<number, IndexedVersion[]>) {}

  // ช่องของลานในวันนั้น (ตามเวอร์ชันที่มีผล) — ก่อนเวอร์ชันแรกไม่มีช่อง
  slotIdsOn(lotId: number, date: string): Set<number> {
    return (
      latestOn(this.versionsByLot.get(lotId) ?? [], date)?.slotIds ?? new Set()
    );
  }

  // ช่องที่อยู่ในผังวันนั้น หรือในผังที่ตั้งไว้หลังจากนั้น
  slotIdsFrom(lotId: number, date: string): Set<number> {
    const later = (this.versionsByLot.get(lotId) ?? []).filter(
      (version) => version.effectiveFrom > date,
    );
    return new Set(
      [this.slotIdsOn(lotId, date), ...later.map((item) => item.slotIds)]
        .map((ids) => [...ids])
        .flat(),
    );
  }

  // ช่องนี้อยู่ในผังทุกวันที่ระบุไหม (การจองหลายวันต้องมีช่องเดิมทุกวัน)
  hasSlotOnAll(lotId: number, slotId: number, dates: string[]): boolean {
    return dates.every((date) => this.slotIdsOn(lotId, date).has(slotId));
  }

  layoutJsonOn(lotId: number, date: string): string | null {
    return (
      latestOn(this.versionsByLot.get(lotId) ?? [], date)?.layoutJson ?? null
    );
  }

  // ผังที่จะเปลี่ยนหลังวันนั้น (ผังหรือช่องต่างจากเวอร์ชันก่อนหน้า) — หน้าเว็บวาดผังของวันที่เลือกได้
  upcoming(
    lotId: number,
    after: string,
  ): {
    effectiveFrom: string;
    layoutJson: string | null;
    slotIds: Set<number>;
  }[] {
    const versions = this.versionsByLot.get(lotId) ?? [];
    return versions.filter((version, index) => {
      if (version.effectiveFrom <= after) return false;
      const previous = versions[index - 1];
      return !previous || !sameContent(previous, version);
    });
  }
}

function sameContent(
  a: { layoutJson: string | null; slotIds: Set<number> },
  b: { layoutJson: string | null; slotIds: Set<number> },
): boolean {
  return (
    a.layoutJson === b.layoutJson &&
    a.slotIds.size === b.slotIds.size &&
    [...a.slotIds].every((id) => b.slotIds.has(id))
  );
}

type Tx = Prisma.TransactionClient;

function latestOn<T extends { effectiveFrom: string }>(
  items: T[],
  date: string,
): T | null {
  let found: T | null = null;
  for (const item of items) {
    if (item.effectiveFrom <= date) found = item;
  }
  return found;
}

// ข้อมูลเวอร์ชันทั้งหมดที่โหลดครั้งเดียวต่อคำขอ แล้วเลือกตามวันในหน่วยความจำ
export class Catalog {
  constructor(
    readonly roundSets: RoundSet[], // เรียงวันมีผลจากเก่าไปใหม่
    private readonly versionsByLot: Map<number, LayoutVersion[]>,
  ) {}

  roundSetOn(date: string): RoundSet | null {
    return latestOn(this.roundSets, date);
  }

  // ไม่มีชุดรอบ = ค่าตั้งต้น 07:01 รอบละ 4 ชม.
  scheduleFor(date: string): RoundSchedule {
    return this.roundSetOn(date)?.schedule ?? DEFAULT_SCHEDULE;
  }

  // วันที่เริ่มใช้ตารางรอบของวันนั้น (ตั้งชุดใหม่แต่เวลาเท่าเดิม = ตารางเดิม); ไม่มีชุดรอบ = ''
  scheduleStartOn(date: string): string {
    return latestOn(this.scheduleChanges(), date)?.effectiveFrom ?? '';
  }

  // ตารางรอบของวันนั้น ตามด้วยตารางที่จะเปลี่ยนหลังจากนั้น
  schedulesFrom(date: string): ScheduleChange[] {
    const changes = this.scheduleChanges();
    return [
      latestOn(changes, date) ?? {
        effectiveFrom: date,
        schedule: DEFAULT_SCHEDULE,
      },
      ...changes.filter((change) => change.effectiveFrom > date),
    ];
  }

  private scheduleChanges(): ScheduleChange[] {
    // วันเดียวกันมีหลายชุด: ใช้ชุดหลัง เหมือน roundSetOn
    const byDate = new Map(
      this.roundSets.map((set) => [set.effectiveFrom, set.schedule]),
    );
    return [...byDate]
      .map(([effectiveFrom, schedule]) => ({ effectiveFrom, schedule }))
      .filter(
        ({ schedule }, index, all) =>
          index === 0 || !sameSchedule(schedule, all[index - 1].schedule),
      );
  }

  roundIdOf(date: string, roundIndex: number): bigint | null {
    return this.roundSetOn(date)?.roundIds[roundIndex] ?? null;
  }

  versionOn(lotId: number, date: string): LayoutVersion | null {
    return latestOn(this.versionsByLot.get(lotId) ?? [], date);
  }

  // [ถาม ข้อ 9] ราคาเป็นระดับทั้งระบบ: ทุกลานตั้งราคาพร้อมกัน จึงอ่านจากลานแรก; ยังไม่เคยตั้ง = ค่าจาก env
  priceFor(date: string): number {
    for (const versions of this.versionsByLot.values()) {
      const rate = latestOn(versions, date)?.rate;
      if (rate !== null && rate !== undefined) return rate;
    }
    return env.pricePerSlotRound;
  }

  // วันที่มีการเปลี่ยนราคา (ของลานแรก) พร้อมราคา — ใช้แสดงประวัติราคา
  rateChanges(): {
    versionId: bigint;
    effectiveFrom: string;
    rate: number;
    createdAt: Date | null;
  }[] {
    const [versions] = [...this.versionsByLot.values()];
    const changes: ReturnType<Catalog['rateChanges']> = [];
    for (const version of versions ?? []) {
      if (version.rate === null) continue;
      if (changes.at(-1)?.rate === version.rate) continue;
      changes.push({
        versionId: version.id,
        effectiveFrom: version.effectiveFrom,
        rate: version.rate,
        createdAt: version.createdAt,
      });
    }
    return changes;
  }
}

// ParkingLayoutVersion / ParkingLayoutSlot / ParkingRate / BookingRound ตามแบบของ SA
// - เปลี่ยนราคา = เวอร์ชันใหม่ของทุกลานที่มีผลตั้งแต่วันที่ (ช่องเหมือนเวอร์ชันก่อนหน้า)
// - แก้ผังหรือเพิ่ม/ลบช่อง = เวอร์ชันของลานนั้นที่มีผลตั้งแต่วันที่เลือก (วันนี้หรือล่วงหน้า) รูปผังอยู่ใน LayoutJson
// - ชุดรอบเวลาอยู่ใน BookingRound (มี EffectiveDate ของตัวเอง) ไม่สร้างเวอร์ชันผัง
@Injectable()
export class LayoutService implements OnApplicationBootstrap {
  private readonly logger = new Logger(LayoutService.name);

  constructor(private readonly prisma: PrismaService) {}

  // เวอร์ชันที่ยังไม่เคยเก็บช่องในผัง (SlotsCount ว่าง: สร้างก่อนมี ParkingLayoutSlot หรือจาก seed) ได้ช่องปัจจุบันของลาน — รันซ้ำได้
  async onApplicationBootstrap(): Promise<void> {
    if (env.nodeEnv === 'test') return;
    try {
      const filled = await this.fillMissingSlots();
      if (filled > 0) this.logger.log({ filled }, 'Layout versions filled');
    } catch (error) {
      this.logger.error(error, 'Could not fill layout version slots');
    }
  }

  async fillMissingSlots(): Promise<number> {
    // + เวอร์ชันที่มีจำนวนช่องแต่ไม่มีช่องในผังเลย ของลานที่เปิดอยู่ (SA สร้างเวอร์ชันไว้ก่อนเพิ่มช่อง — ผักทั่วไป 2 บน YCSDB)
    const versions = await this.prisma.parkingLayoutVersion.findMany({
      where: {
        OR: [
          { slotsCount: null },
          { slots: { none: {} }, parking: { isActive: true } },
        ],
      },
      select: {
        parkingLayoutId: true,
        parkingId: true,
        layoutJson: true,
        slotsCount: true,
        createdBy: true,
      },
    });
    let filled = 0;
    for (const version of versions) {
      await this.prisma.$transaction(async (tx) => {
        const slotIds = await this.slotIdsOf(tx, version.parkingId);
        // ลานที่ยังไม่มีช่องเลย: คงจำนวนช่องที่ตั้งไว้เดิม (ข้อมูลของ SA) ไม่เขียนทับเป็น 0
        if (version.slotsCount !== null && slotIds.size === 0) return;
        await this.writeVersion(
          tx,
          version.parkingLayoutId,
          { layoutJson: version.layoutJson, slotIds },
          version.createdBy ?? 'SYSTEM',
        );
        filled += 1;
      });
    }
    return filled;
  }

  // ช่องของลาน (รหัสช่อง → ParkingSlotID) ที่ยังไม่ถูกลบ — codes = เฉพาะรหัสที่ระบุ
  private async slotIdsOf(
    tx: Tx,
    parkingId: bigint,
    codes?: string[],
  ): Promise<Map<string, bigint>> {
    const slots = await tx.parkingSlot.findMany({
      where: {
        parkingId,
        isActive: true,
        ...(codes ? { slot: { in: codes } } : {}),
      },
      select: { parkingSlotId: true, slot: true },
    });
    return new Map(slots.map((slot) => [slot.slot, slot.parkingSlotId]));
  }

  // รูปผังที่ใช้เรียงแถว: LayoutJson ของเวอร์ชัน หรือผังตั้งต้นของลานจริง (ลานที่ไม่เคยแก้ผัง)
  private async drawingOf(
    tx: Tx,
    parkingId: bigint,
    layoutJson: string | null,
  ) {
    const saved = parseStoredLayout(layoutJson);
    if (saved) return saved;
    const lot = await tx.parking.findUnique({
      where: { parkingId },
      select: { parkingName: true },
    });
    return lot ? layoutOf(lot.parkingName) : null;
  }

  // เขียนผังของเวอร์ชันหนึ่ง: รูปผัง + ช่องในผัง (แถว ลำดับ) + จำนวนช่องและจำนวนแถว
  private async writeVersion(
    tx: Tx,
    versionId: bigint,
    content: VersionContent,
    actor: string,
  ): Promise<void> {
    const parkingId = (
      await tx.parkingLayoutVersion.findUniqueOrThrow({
        where: { parkingLayoutId: versionId },
        select: { parkingId: true },
      })
    ).parkingId;
    const snapshot = layoutSnapshot(
      await this.drawingOf(tx, parkingId, content.layoutJson),
      [...content.slotIds.keys()],
      compareSlotLabels,
    );
    await tx.parkingLayoutSlot.deleteMany({
      where: { parkingLayoutId: versionId },
    });
    await tx.parkingLayoutSlot.createMany({
      data: snapshot.slots.map((slot) => ({
        parkingLayoutId: versionId,
        parkingSlotId: content.slotIds.get(slot.slotCode),
        prefixRowCode: slot.rowCode,
        rowSequence: slot.rowSequence,
        slotSequence: slot.slotSequence,
        slotCode: slot.slotCode,
        createdBy: actor,
      })),
    });
    await tx.parkingLayoutVersion.update({
      where: { parkingLayoutId: versionId },
      data: {
        layoutJson: content.layoutJson,
        slotsCount: snapshot.slotsCount,
        rowsCount: snapshot.rowsCount,
      },
    });
  }

  // บันทึกผังของลานให้มีผลตั้งแต่วันที่ (ใน transaction เดียวกับการแก้ช่อง)
  // เวอร์ชันหลังจากนั้นที่ยังเป็นผังเดิมได้ผังใหม่ด้วย; เวอร์ชันหลังที่ตั้งผังอื่นไว้แล้วไม่ถูกเขียนทับ
  async saveLayout(
    tx: Tx,
    parkingId: bigint,
    actor: string,
    change: {
      effectiveFrom: string;
      layoutJson: string | null;
      slotCodes: string[];
    },
  ): Promise<void> {
    await this.ensureVersionAt(tx, parkingId, change.effectiveFrom, actor);
    const versions = await tx.parkingLayoutVersion.findMany({
      where: {
        parkingId,
        isActive: true,
        effectiveDate: { gte: toDbDate(change.effectiveFrom) },
      },
      select: {
        parkingLayoutId: true,
        layoutJson: true,
        slots: { select: { parkingSlotId: true } },
      },
      orderBy: { effectiveDate: 'asc' },
    });
    const contentOf = (version: (typeof versions)[number]) => ({
      layoutJson: version.layoutJson,
      slotIds: new Set(
        version.slots.flatMap((slot) =>
          slot.parkingSlotId === null ? [] : [Number(slot.parkingSlotId)],
        ),
      ),
    });
    const before = contentOf(versions[0]);
    const content: VersionContent = {
      layoutJson: change.layoutJson,
      slotIds: await this.slotIdsOf(tx, parkingId, change.slotCodes),
    };
    for (const [index, version] of versions.entries()) {
      if (index > 0 && !sameContent(contentOf(version), before)) break;
      await this.writeVersion(tx, version.parkingLayoutId, content, actor);
    }
  }

  // เพิ่ม/ลบช่องทีละช่อง (มีผลวันนี้): ช่องทั้งหมดที่ยังไม่ถูกลบ กับรูปผังของเวอร์ชันวันนี้
  async syncLayout(
    tx: Tx,
    parkingId: bigint,
    actor: string,
    now: Date = new Date(),
  ): Promise<void> {
    const today = todayInBangkok(now);
    const index = await this.layoutIndex(tx);
    await this.saveLayout(tx, parkingId, actor, {
      effectiveFrom: today,
      layoutJson: index.layoutJsonOn(Number(parkingId), today),
      slotCodes: [...(await this.slotIdsOf(tx, parkingId)).keys()],
    });
  }

  async layoutIndex(client: Tx = this.prisma): Promise<LayoutIndex> {
    const versions = await client.parkingLayoutVersion.findMany({
      where: { isActive: true },
      select: {
        parkingId: true,
        effectiveDate: true,
        layoutJson: true,
        slots: { select: { parkingSlotId: true } },
      },
      orderBy: [{ effectiveDate: 'asc' }, { parkingLayoutId: 'asc' }],
    });
    const byLot = new Map<number, IndexedVersion[]>();
    for (const version of versions) {
      const lotId = Number(version.parkingId);
      byLot.set(lotId, [
        ...(byLot.get(lotId) ?? []),
        {
          effectiveFrom: fromDbDate(version.effectiveDate),
          layoutJson: version.layoutJson,
          slotIds: new Set(
            version.slots.flatMap((slot) =>
              slot.parkingSlotId === null ? [] : [Number(slot.parkingSlotId)],
            ),
          ),
        },
      ]);
    }
    return new LayoutIndex(byLot);
  }

  // ตารางรอบห้ามเปลี่ยนจนจบ transaction: ผู้ที่จะเปลี่ยนตาราง (lockRoundsForChange) ต้องรอ
  async lockRoundsForUse(tx: Tx): Promise<void> {
    await tx.$queryRaw`SELECT TOP 1 RoundID FROM BookingRound WITH (TABLOCK, HOLDLOCK)`;
  }

  // จะเปลี่ยนตารางรอบ: รอให้การนำเข้าที่กำลังบันทึกจบก่อน แล้วจึงตรวจการจอง
  // หลังล็อกต้องอ่าน BookingRound ผ่าน tx เท่านั้น (connection อื่นจะรอล็อกนี้)
  async lockRoundsForChange(tx: Tx): Promise<void> {
    await tx.$queryRaw`SELECT TOP 1 RoundID FROM BookingRound WITH (TABLOCKX, HOLDLOCK)`;
  }

  async catalog(client: Tx = this.prisma): Promise<Catalog> {
    const [rounds, versions] = await Promise.all([
      client.bookingRound.findMany({
        where: { isActive: true },
        orderBy: [{ effectiveDate: 'asc' }, { roundSequence: 'asc' }],
      }),
      client.parkingLayoutVersion.findMany({
        where: { isActive: true },
        include: {
          rates: {
            where: { isActive: true },
            orderBy: { parkingRateId: 'desc' },
          },
        },
        orderBy: [{ effectiveDate: 'asc' }, { parkingLayoutId: 'asc' }],
      }),
    ]);

    const sets = new Map<string, typeof rounds>();
    for (const row of rounds) {
      sets.set(row.roundNo, [...(sets.get(row.roundNo) ?? []), row]);
    }
    const roundSets: RoundSet[] = [...sets.entries()]
      .map(([roundNo, rows]) => ({
        roundNo,
        effectiveFrom: fromDbDate(rows[0].effectiveDate),
        schedule: scheduleOfRows(rows),
        roundIds: rows.map((row) => row.roundId),
        createdAt: rows[0].createDate,
      }))
      .sort(
        (a, b) =>
          a.effectiveFrom.localeCompare(b.effectiveFrom) ||
          a.roundNo.localeCompare(b.roundNo),
      );

    const versionsByLot = new Map<number, LayoutVersion[]>();
    for (const version of versions) {
      const lotId = Number(version.parkingId);
      const item: LayoutVersion = {
        id: version.parkingLayoutId,
        lotId,
        effectiveFrom: fromDbDate(version.effectiveDate),
        rate: version.rates[0] ? Number(version.rates[0].rateAmount) : null,
        createdAt: version.createdDate,
      };
      versionsByLot.set(lotId, [...(versionsByLot.get(lotId) ?? []), item]);
    }
    return new Catalog(roundSets, versionsByLot);
  }

  // เปลี่ยนราคา ตั้งแต่วันที่: ทุกลานมีเวอร์ชันที่วันนั้น แล้วส่งราคาใหม่ต่อไปยังเวอร์ชันหลังจากนั้น
  // ที่ยังใช้ราคาเดิมอยู่ (เวอร์ชันหลังที่ตั้งราคาอื่นไว้เองแล้วไม่ถูกเขียนทับ)
  async applyChange(
    tx: Tx,
    change: { effectiveFrom: string; rate: number },
    actor: string,
  ): Promise<void> {
    const lots = await tx.parking.findMany({
      where: { isActive: true },
      select: { parkingId: true },
    });
    for (const { parkingId } of lots) {
      const target = await this.ensureVersionAt(
        tx,
        parkingId,
        change.effectiveFrom,
        actor,
      );
      const versions = await tx.parkingLayoutVersion.findMany({
        where: { parkingId, isActive: true },
        include: {
          rates: {
            where: { isActive: true },
            orderBy: { parkingRateId: 'desc' },
          },
        },
        orderBy: { effectiveDate: 'asc' },
      });
      const index = versions.findIndex(
        (version) => version.parkingLayoutId === target,
      );
      const before = index > 0 ? versions[index - 1] : null;
      const later = versions.slice(index);

      {
        const rateOf = (version: (typeof versions)[number]) =>
          version.rates[0] ? Number(version.rates[0].rateAmount) : null;
        const oldRate = before ? rateOf(before) : rateOf(later[0]);
        for (const [i, version] of later.entries()) {
          if (i > 0 && rateOf(version) !== oldRate) break;
          await tx.parkingRate.updateMany({
            where: { parkingLayoutId: version.parkingLayoutId, isActive: true },
            data: { isActive: false },
          });
          await tx.parkingRate.create({
            data: {
              parkingLayoutId: version.parkingLayoutId,
              rateAmount: change.rate,
              createdBy: actor,
            },
          });
        }
      }
    }
  }

  // เวอร์ชันของลานที่วันนั้นพอดี — ไม่มีก็สร้างโดยใช้ราคา รูปผัง และช่องในผังของเวอร์ชันก่อนหน้า
  private async ensureVersionAt(
    tx: Tx,
    parkingId: bigint,
    date: string,
    actor: string,
  ): Promise<bigint> {
    const versions = await tx.parkingLayoutVersion.findMany({
      where: { parkingId, isActive: true },
      include: {
        rates: {
          where: { isActive: true },
          orderBy: { parkingRateId: 'desc' },
        },
        slots: true,
      },
      orderBy: { effectiveDate: 'asc' },
    });
    const exact = versions.find(
      (version) => fromDbDate(version.effectiveDate) === date,
    );
    if (exact) return exact.parkingLayoutId;

    const before = [...versions]
      .reverse()
      .find((version) => fromDbDate(version.effectiveDate) < date);
    const source = before ?? versions[0];
    const rate = source?.rates[0]
      ? Number(source.rates[0].rateAmount)
      : (await this.catalog(tx)).priceFor(date);
    const versionId = await this.createVersion(tx, {
      parkingId,
      date,
      rate,
      // เลขเวอร์ชันเป็นตัวเลขตามตัวอย่างของ SA
      versionNo: String(versions.length + 1),
      actor,
    });
    // ช่องและรูปผังเหมือนเวอร์ชันก่อนหน้า; ลานใหม่หรือเวอร์ชันก่อนหน้ายังไม่มีช่อง = ช่องปัจจุบันของลาน
    if (source && source.slots.length > 0) {
      await tx.parkingLayoutSlot.createMany({
        data: source.slots.map((slot) => ({
          parkingLayoutId: versionId,
          parkingSlotId: slot.parkingSlotId,
          prefixRowCode: slot.prefixRowCode?.trim() ?? null,
          rowSequence: slot.rowSequence,
          slotSequence: slot.slotSequence,
          slotCode: slot.slotCode,
          createdBy: actor,
        })),
      });
      await tx.parkingLayoutVersion.update({
        where: { parkingLayoutId: versionId },
        data: {
          layoutJson: source.layoutJson,
          slotsCount: source.slotsCount,
          rowsCount: source.rowsCount,
        },
      });
    } else {
      await this.writeVersion(
        tx,
        versionId,
        {
          layoutJson: source?.layoutJson ?? null,
          slotIds: await this.slotIdsOf(tx, parkingId),
        },
        actor,
      );
    }
    return versionId;
  }

  private async createVersion(
    tx: Tx,
    input: {
      parkingId: bigint;
      date: string;
      rate: number;
      versionNo: string;
      actor: string;
    },
  ): Promise<bigint> {
    const version = await tx.parkingLayoutVersion.create({
      data: {
        parkingId: input.parkingId,
        versionNo: input.versionNo,
        effectiveDate: toDbDate(input.date),
        createdBy: input.actor,
        rates: { create: { rateAmount: input.rate, createdBy: input.actor } },
      },
    });
    return version.parkingLayoutId;
  }

  // ลานใหม่: เวอร์ชันแรกมีผลวันนี้ ใช้ราคาปัจจุบัน (ยังไม่มีช่อง)
  async createFirstVersion(
    tx: Tx,
    parkingId: bigint,
    actor: string,
    now: Date = new Date(),
  ): Promise<void> {
    await this.ensureVersionAt(tx, parkingId, todayInBangkok(now), actor);
  }
}
