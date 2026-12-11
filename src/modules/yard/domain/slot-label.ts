// ป้ายช่องแบบบอกลาน "อาคารจอด 5 · 12" ตาม Screen Design (ชื่อลานคู่กับช่อง) — DDL ของ SA ไม่มีรหัสลาน
// เลขช่องซ้ำกันข้ามลาน (ทุกลานมีช่อง 1) ทุกที่ที่แสดงช่องนอกผังของลาน (ตั๋ว ใบเสร็จ รายการจอง ค่าปรับ แจ้งเตือน รายงาน) จึงใช้ป้ายนี้
export const SLOT_LABEL_SEPARATOR = ' · ';

export function slotLabel(lotName: string, slotCode: string): string {
  return `${lotName}${SLOT_LABEL_SEPARATOR}${slotCode}`;
}

// lot.code = ชื่อลาน (ใช้เป็นตัวระบุลานในหน้าเว็บ)
export type SlotWithLot = { code: string; lot: { code: string } };

export function labelOf(slot: SlotWithLot): string {
  return slotLabel(slot.lot.code, slot.code);
}

// ตัดที่ตัวคั่นตัวสุดท้าย (ชื่อลานมีช่องว่างได้ รหัสช่องไม่มีตัวคั่น): "อาคารจอด 5 · 12" → ลาน "อาคารจอด 5" ช่อง "12"
export function parseSlotLabel(
  label: string,
): { lot: string; code: string } | null {
  const at = label.lastIndexOf(SLOT_LABEL_SEPARATOR);
  if (at <= 0 || at + SLOT_LABEL_SEPARATOR.length >= label.length) return null;
  return {
    lot: label.slice(0, at).trim(),
    code: label.slice(at + SLOT_LABEL_SEPARATOR.length).trim(),
  };
}

// เรียงแบบตัวเลข: ช่อง 2 มาก่อนช่อง 10
export function compareSlotLabels(a: string, b: string): number {
  return a.localeCompare(b, 'th', { numeric: true });
}

export function sortedLabels(slots: SlotWithLot[]): string[] {
  return slots.map(labelOf).sort(compareSlotLabels);
}

// select ของ Prisma (ParkingSlot) ที่ได้ข้อมูลพอสร้างป้ายเต็ม
export const SLOT_WITH_LOT = {
  slot: true,
  parking: { select: { parkingName: true } },
} as const;

export type DbSlotWithLot = {
  slot: string;
  parking: { parkingName: string };
};

export function dbSlotLabel(slot: DbSlotWithLot): string {
  return slotLabel(slot.parking.parkingName, slot.slot);
}

export function sortedDbLabels(slots: DbSlotWithLot[]): string[] {
  return [...new Set(slots.map(dbSlotLabel))].sort(compareSlotLabels);
}
