import { roundRows } from '../../layout/domain/round-set.js';
import { roundLabel, type RoundKey, type RoundSchedule } from './rounds.js';

export type ImportDetailSlot = {
  code: string;
  lotId: number;
  lot: { name: string };
};

// หนึ่งแถวของ ImportFileDetail ในส่วนที่คิดจากวัน รอบ และช่อง
export type ImportDetailUsage = {
  serviceDate: string;
  lotId: number;
  lotName: string;
  slotCode: string;
  round: string;
  roundSequence: number;
  startTime: Date;
  endTime: Date;
};

// 1 แถว = 1 วันบริการ × 1 รอบ × 1 ช่อง (ละเอียดเท่า BookingDetail)
// [ถาม SA] DDL ไม่ได้บอกว่า 1 แถวคืออะไร และคอลัมน์ Round เก็บอะไร — ตอนนี้เก็บป้ายรอบ "07:01-11:00"
export function importDetailUsages(
  keys: RoundKey[],
  slots: ImportDetailSlot[],
  schedule: RoundSchedule,
): ImportDetailUsage[] {
  const rounds = roundRows(schedule);
  return keys.flatMap(({ serviceDate, roundIndex }) => {
    const { roundSequence, startTime, endTime } = rounds[roundIndex];
    return slots.map((slot) => ({
      serviceDate,
      lotId: slot.lotId,
      lotName: slot.lot.name,
      slotCode: slot.code,
      round: roundLabel(roundIndex, schedule),
      roundSequence,
      startTime,
      endTime,
    }));
  });
}
