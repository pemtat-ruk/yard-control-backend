import type { LotLayout } from '../../yard/domain/lot-layout.js';

// ช่องหนึ่งช่องในผังของเวอร์ชัน (ParkingLayoutSlot ของ SA)
export type LayoutSlotRow = {
  slotCode: string;
  rowCode: string; // PrefixRowCode: A, B, C ... ตามแถวช่องจากบนลงล่าง
  rowSequence: number; // ลำดับแถว เริ่ม 1
  slotSequence: number; // ลำดับช่องทั้งลาน เริ่ม 1 (เรียงตามแถว แล้วซ้ายไปขวา)
};

export type LayoutSnapshot = {
  slots: LayoutSlotRow[];
  slotsCount: number;
  rowsCount: number;
};

const LETTERS = 26;
const CHAR_A = 65;

// 0 → A, 25 → Z, 26 → AA (PrefixRowCode เก็บได้ 5 ตัวอักษร)
export function rowCodeOf(index: number): string {
  let code = '';
  let n = index + 1;
  while (n > 0) {
    const rest = (n - 1) % LETTERS;
    code = String.fromCharCode(CHAR_A + rest) + code;
    n = Math.floor((n - 1) / LETTERS);
  }
  return code;
}

// ผังวาดของลาน (ParkingExtra.Layout) → แถวและลำดับช่องตามแบบ SA
// เอาเฉพาะแถวที่มีช่อง (ทางรถและป้ายไม่นับ); ช่องที่ไม่อยู่ในผังต่อท้ายเป็นแถวสุดท้าย (หน้าเว็บแสดงแบบเดียวกัน)
// ช่องที่ไม่ใช่ช่องของลานนี้ (slotCodes) ถูกข้าม
export function layoutSnapshot(
  layout: LotLayout | null,
  slotCodes: string[],
  compare: (a: string, b: string) => number,
): LayoutSnapshot {
  const known = new Set(slotCodes);
  const placed = new Set<string>();
  const rows: string[][] = [];
  for (const row of layout?.rows ?? []) {
    if (row.kind !== 'slots') continue;
    const codes = row.cells.flatMap((cell) =>
      'slot' in cell && known.has(cell.slot) && !placed.has(cell.slot)
        ? [cell.slot]
        : [],
    );
    codes.forEach((code) => placed.add(code));
    if (codes.length > 0) rows.push(codes);
  }
  const rest = slotCodes.filter((code) => !placed.has(code)).sort(compare);
  if (rest.length > 0) rows.push(rest);

  let sequence = 0;
  const slots = rows.flatMap((codes, rowIndex) =>
    codes.map((slotCode) => ({
      slotCode,
      rowCode: rowCodeOf(rowIndex),
      rowSequence: rowIndex + 1,
      slotSequence: ++sequence,
    })),
  );
  return { slots, slotsCount: slots.length, rowsCount: rows.length };
}
