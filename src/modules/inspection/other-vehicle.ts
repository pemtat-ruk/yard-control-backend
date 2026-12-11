import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { RoundSchedule } from '../booking/domain/rounds.js';
import { otherVehicleBlock, overlaps } from '../yard/domain/other-vehicle.js';
import type { UsageWindow } from '../yard/domain/usage.js';

type Client = PrismaService | Prisma.TransactionClient;

// มีรถคันอื่นจอดอยู่ = ผลตรวจ OCCUPIED (รถของผู้จองออกแล้ว มีรถอื่นจอดแทน) และสถานะช่องของรายการนั้นยังเป็น OCCUPIED
// รถคันนั้นออก = สถานะช่องเป็น AVAILABLE ส่วนผลตรวจคงเดิมไว้เป็นประวัติ — ไม่มีการล้างเองตามเวลา
export function otherVehicleParked(slotIds?: number[]) {
  return {
    inspectionResult: 'OCCUPIED',
    trans: {
      status: { statusCode: 'OCCUPIED' },
      ...(slotIds ? { parkingSlotId: { in: slotIds } } : {}),
    },
  } satisfies Prisma.ParkingInspectionWhereInput;
}

// ช่องที่มีรถคันอื่นจอดอยู่ → เวลาที่ผู้ตรวจบันทึก (มีหลายรายการ ใช้รายการแรก)
export async function loadOtherVehicles(
  client: Client,
  slotIds?: number[],
): Promise<Map<number, Date>> {
  const rows = await client.parkingInspection.findMany({
    where: otherVehicleParked(slotIds),
    select: {
      inspectedDateTime: true,
      notificationDateTime: true,
      trans: { select: { parkingSlotId: true } },
    },
  });
  const since = new Map<number, Date>();
  for (const row of rows) {
    const slotId = Number(row.trans.parkingSlotId);
    const at = row.inspectedDateTime ?? row.notificationDateTime;
    const first = since.get(slotId);
    if (!first || at < first) since.set(slotId, at);
  }
  return since;
}

// ช่องที่จองช่วงเวลาเหล่านี้ไม่ได้ เพราะมีรถคันอื่นจอดอยู่
export async function blockedByOtherVehicle(
  client: Client,
  windows: UsageWindow[],
  now: Date,
  scheduleFor: (serviceDate: string) => RoundSchedule,
  slotIds?: number[],
): Promise<Set<number>> {
  const block = otherVehicleBlock(now, scheduleFor);
  if (!windows.some((window) => overlaps(window, block))) return new Set();
  return new Set((await loadOtherVehicles(client, slotIds)).keys());
}
