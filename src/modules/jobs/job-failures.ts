// งานตามเวลารันทุกนาที ข้อผิดพลาดเดิมจึงเกิดซ้ำได้ตลอด
// บันทึกเรื่องเดิมของรายการเดิมไม่เกินชั่วโมงละครั้ง SystemErrorLog จะได้ไม่ล้น
const REPEAT_AFTER_MS = 60 * 60 * 1000;

export class FailureThrottle {
  private readonly lastAt = new Map<string, number>();

  // true = ถึงเวลาบันทึก (และจำเวลานี้ไว้)
  shouldRecord(key: string, now: Date): boolean {
    const time = now.getTime();
    // ลบรายการที่พ้นช่วงแล้ว ไม่ให้ค้างในหน่วยความจำไปเรื่อยๆ
    for (const [old, at] of this.lastAt) {
      if (time - at >= REPEAT_AFTER_MS) this.lastAt.delete(old);
    }
    if (this.lastAt.has(key)) return false;
    this.lastAt.set(key, time);
    return true;
  }
}
