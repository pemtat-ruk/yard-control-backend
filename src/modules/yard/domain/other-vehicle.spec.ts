import {
  DEFAULT_SCHEDULE,
  type RoundSchedule,
} from '../../booking/domain/rounds.js';
import {
  otherVehicleBlock,
  overlaps,
  requestWindows,
} from './other-vehicle.js';

const bangkok = (text: string) => new Date(`${text}+07:00`);
const always = () => DEFAULT_SCHEDULE;
const blockEnd = (
  now: string,
  scheduleFor: (date: string) => RoundSchedule = always,
) => otherVehicleBlock(bangkok(now), scheduleFor).endsAt;

describe('rounds blocked while another vehicle is parked', () => {
  it('covers the current round and the next one', () => {
    expect(blockEnd('2026-12-01T11:30:00')).toEqual(
      bangkok('2026-12-01T19:01:00'),
    );
  });

  it('moves on exactly when a round ends (the hh:00 minute is still the old round)', () => {
    expect(blockEnd('2026-12-01T11:00:59')).toEqual(
      bangkok('2026-12-01T15:01:00'),
    );
    expect(blockEnd('2026-12-01T11:01:00')).toEqual(
      bangkok('2026-12-01T19:01:00'),
    );
  });

  it('crosses midnight and the start of the service day', () => {
    expect(blockEnd('2026-12-01T23:30:00')).toEqual(
      bangkok('2026-12-02T07:01:00'),
    );
    expect(blockEnd('2026-12-02T01:00:00')).toEqual(
      bangkok('2026-12-02T07:01:00'),
    );
    expect(blockEnd('2026-12-02T03:30:00')).toEqual(
      bangkok('2026-12-02T11:01:00'),
    );
  });

  it('uses the new schedule for the next round', () => {
    const change = (date: string): RoundSchedule =>
      date < '2026-12-02' ? DEFAULT_SCHEDULE : { firstHour: 7, roundHours: 12 };
    expect(blockEnd('2026-12-02T04:00:00', change)).toEqual(
      bangkok('2026-12-02T19:01:00'),
    );
  });

  it('blocks the first coming round when no round is running', () => {
    // ตารางเดิมจบ 07:01 ตารางใหม่เริ่ม 09:01
    const gap = (date: string): RoundSchedule =>
      date < '2026-12-02' ? DEFAULT_SCHEDULE : { firstHour: 9, roundHours: 4 };
    expect(blockEnd('2026-12-02T08:00:00', gap)).toEqual(
      bangkok('2026-12-02T13:01:00'),
    );
  });

  it('refuses the current and next rounds, and allows the one after', () => {
    const block = otherVehicleBlock(bangkok('2026-12-01T11:30:00'), always);
    const blocked = (startRound: number, roundCount = 1) =>
      requestWindows(
        {
          startDate: '2026-12-01',
          endDate: '2026-12-01',
          startRound,
          roundCount,
        },
        DEFAULT_SCHEDULE,
      ).some((window) => overlaps(window, block));
    expect(blocked(1)).toBe(true);
    expect(blocked(2)).toBe(true);
    expect(blocked(3)).toBe(false);
    expect(blocked(2, 3)).toBe(true);
  });

  it('checks every booked day, not the skipped ones', () => {
    const block = otherVehicleBlock(bangkok('2026-12-02T11:30:00'), always);
    const blocked = (skipDates?: string[]) =>
      requestWindows(
        {
          startDate: '2026-12-01',
          endDate: '2026-12-03',
          startRound: 1,
          roundCount: 1,
          skipDates,
        },
        DEFAULT_SCHEDULE,
      ).some((window) => overlaps(window, block));
    expect(blocked()).toBe(true);
    expect(blocked(['2026-12-02'])).toBe(false);
  });
});
