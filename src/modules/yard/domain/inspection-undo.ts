// เลิกทำ "รถออกแล้ว" ได้ภายในเวลาสั้นๆ หลังกด เฉพาะผู้ตรวจคนที่บันทึกเอง — กันกดพลาดโดยไม่ต้องถามยืนยันทุกครั้ง
// (ถ้ายกเลิกได้ตลอด ผลตรวจจะเชื่อถือไม่ได้ และช่องที่ปล่อยไปแล้วอาจถูกจองต่อแล้ว)
export const INSPECTION_UNDO_MINUTES = 10;
const MS_PER_MINUTE = 60 * 1000;

// การดำเนินการที่เลิกทำได้: ไม่ดำเนินการ (รถออก, รถออกแต่มีรถอื่นจอด) และแจ้งเตือน
// ค่าปรับยกเลิกผ่านทางนี้ไม่ได้ (เป็นเอกสารแยก) และ "ยังจอดอยู่" ไม่มีการดำเนินการให้เลิก
const UNDOABLE_ACTIONS = ['NO_ACTION', 'WARNING'];

export type InspectionUndoError =
  'INSPECTION_UNDO_NOT_ALLOWED' | 'INSPECTION_UNDO_EXPIRED';

// ผลตรวจล่าสุดของงานตรวจ (ParkingInspection): ผู้บันทึก = UpdateBy, เวลาที่บันทึก = InspectedDateTime
export function checkInspectionUndo(
  inspection: {
    updateBy: string | null;
    inspectionAction: string | null;
    inspectedDateTime: Date | null;
    // บันทึกแล้วว่ารถคันอื่นที่จอดแทนออกไป: ช่องว่างแล้ว ย้อนกลับเป็นหมดเวลาไม่ได้
    otherVehicleLeft: boolean;
  },
  actor: string,
  now: Date,
): InspectionUndoError | null {
  if (
    inspection.otherVehicleLeft ||
    inspection.inspectedDateTime === null ||
    inspection.inspectionAction === null ||
    !UNDOABLE_ACTIONS.includes(inspection.inspectionAction) ||
    inspection.updateBy !== actor
  ) {
    return 'INSPECTION_UNDO_NOT_ALLOWED';
  }
  const age = now.getTime() - inspection.inspectedDateTime.getTime();
  return age > INSPECTION_UNDO_MINUTES * MS_PER_MINUTE
    ? 'INSPECTION_UNDO_EXPIRED'
    : null;
}
