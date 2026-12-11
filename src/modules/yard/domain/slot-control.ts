// สถานะช่องที่ตั้งด้วยมือ (ParkingSlotControl) มีช่วงเวลาของตัวเอง จึงต้องดูตามเวลาที่จะใช้ช่อง ไม่ใช่เวลาที่กำลังตรวจ
export type SlotControl = {
  status: string;
  startsAt: Date;
  endsAt: Date | null; // null = จนกว่าจะเปลี่ยน
};
export type TimeWindow = { startsAt: Date; endsAt: Date };

const CLOSED = 'CLOSED';

const inEffect = (control: SlotControl, at: number) =>
  control.startsAt.getTime() <= at &&
  (control.endsAt === null || control.endsAt.getTime() > at);

// ช่องปิดอยู่ตอนใดตอนหนึ่งของช่วงใช้งานไหม — เวลาเดียวกันมีหลายรายการ ใช้รายการที่เริ่มล่าสุด (เหมือน slotFromDb)
// สถานะเปลี่ยนได้เฉพาะตอนที่รายการใดเริ่มหรือสิ้นสุด จึงตรวจแค่จุดเหล่านั้นกับตอนเริ่มใช้งาน
export function isClosedDuring(
  controls: SlotControl[],
  { startsAt, endsAt }: TimeWindow,
): boolean {
  const start = startsAt.getTime();
  const changes = controls
    .flatMap((control) => [control.startsAt, control.endsAt])
    .flatMap((time) => (time ? [time.getTime()] : []))
    .filter((time) => time > start && time < endsAt.getTime());
  return [start, ...changes].some((at) => {
    const current = controls
      .filter((control) => inEffect(control, at))
      .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
    return current?.status === CLOSED;
  });
}
