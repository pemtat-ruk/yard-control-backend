import { addDays, todayInBangkok } from '../../../common/service-date.js';
import {
  roundsPerDay,
  roundWindow,
  serviceDates,
  usageWindow,
  type BookingRequest,
  type RoundSchedule,
} from '../../booking/domain/rounds.js';
import type { UsageWindow } from './usage.js';

// มีรถคันอื่นจอดในช่อง (รถของผู้จองออกไปแล้ว): ไม่รู้ว่าจะออกเมื่อไร จึงปิดจองรอบปัจจุบันและรอบถัดไป
// คิดใหม่จากเวลาปัจจุบันทุกครั้ง จนกว่าผู้ตรวจบันทึกว่ารถคันนั้นออกแล้ว
// ช่วงรอยต่อที่ไม่มีรอบ (วันที่ตารางรอบเปลี่ยน) ปิดถึงสิ้นสุดรอบแรกที่จะถึง
export function otherVehicleBlock(
  now: Date,
  scheduleFor: (serviceDate: string) => RoundSchedule,
): UsageWindow {
  const today = todayInBangkok(now);
  // วันบริการข้ามเที่ยงคืน จึงเริ่มจากเมื่อวาน และเผื่อถึงมะรืนสำหรับตารางที่รอบยาว
  const rounds = [-1, 0, 1, 2]
    .map((offset) => addDays(today, offset))
    .flatMap((date) => {
      const schedule = scheduleFor(date);
      return Array.from({ length: roundsPerDay(schedule) }, (_, index) =>
        roundWindow(date, index, schedule),
      );
    })
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const current = rounds.find(
    (round) => round.startsAt <= now && now < round.endsAt,
  );
  const nextFrom = current?.endsAt ?? now;
  const next = rounds.find((round) => round.startsAt >= nextFrom);
  return { startsAt: now, endsAt: next?.endsAt ?? nextFrom };
}

export function overlaps(a: UsageWindow, b: UsageWindow): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

// ช่วงเวลาใช้ช่องของแต่ละวันในคำขอจอง
export function requestWindows(
  request: BookingRequest,
  schedule: RoundSchedule,
): UsageWindow[] {
  return serviceDates(request).map((date) =>
    usageWindow(date, request.startRound, request.roundCount, schedule),
  );
}
