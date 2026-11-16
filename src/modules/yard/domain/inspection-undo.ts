// เลิกทำ "รถออกแล้ว" ได้ภายในเวลาสั้นๆ หลังกด เฉพาะผู้ตรวจคนที่บันทึกเอง — กันกดพลาดโดยไม่ต้องถามยืนยันทุกครั้ง
// (ถ้ายกเลิกได้ตลอด ผลตรวจจะเชื่อถือไม่ได้ และช่องที่ปล่อยไปแล้วอาจถูกจองต่อแล้ว)
export const INSPECTION_UNDO_MINUTES = 10;
const MS_PER_MINUTE = 60 * 1000;

export type InspectionUndoError =
  'INSPECTION_UNDO_NOT_ALLOWED' | 'INSPECTION_UNDO_EXPIRED';

export function checkInspectionUndo(
  inspection: { inspectedBy: string; result: string; createdDate: Date },
  actor: string,
  now: Date,
): InspectionUndoError | null {
  // เลิกทำได้ทุกผล (รถออก, รถออกแต่มีรถอื่นจอด, แจ้งเตือน) — ค่าปรับยกเลิกผ่านทางนี้ไม่ได้ (เป็นเอกสารแยก)
  if (
    inspection.result === 'STILL_PARKED' ||
    inspection.inspectedBy !== actor
  ) {
    return 'INSPECTION_UNDO_NOT_ALLOWED';
  }
  const age = now.getTime() - inspection.createdDate.getTime();
  return age > INSPECTION_UNDO_MINUTES * MS_PER_MINUTE
    ? 'INSPECTION_UNDO_EXPIRED'
    : null;
}
