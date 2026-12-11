import { FailureThrottle } from './job-failures.js';

const at = (time: string) => new Date(`2026-11-30T${time}:00.000Z`);

describe('FailureThrottle', () => {
  it('records the same failure once an hour', () => {
    const throttle = new FailureThrottle();
    expect(throttle.shouldRecord('SLOT:1', at('09:00'))).toBe(true);
    expect(throttle.shouldRecord('SLOT:1', at('09:01'))).toBe(false);
    expect(throttle.shouldRecord('SLOT:1', at('09:59'))).toBe(false);
    expect(throttle.shouldRecord('SLOT:1', at('10:00'))).toBe(true);
  });

  it('records different failures separately', () => {
    const throttle = new FailureThrottle();
    throttle.shouldRecord('SLOT:1', at('09:00'));
    expect(throttle.shouldRecord('SLOT:2', at('09:00'))).toBe(true);
  });
});
