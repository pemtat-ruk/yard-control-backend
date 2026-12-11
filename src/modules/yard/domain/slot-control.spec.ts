import { isClosedDuring, type SlotControl } from './slot-control.js';

const at = (text: string) => new Date(`${text}:00+07:00`);
const control = (
  status: string,
  from: string,
  to: string | null = null,
): SlotControl => ({
  status,
  startsAt: at(from),
  endsAt: to === null ? null : at(to),
});
const ROUND = {
  startsAt: at('2026-12-03T07:01'),
  endsAt: at('2026-12-03T11:01'),
};

describe('isClosedDuring', () => {
  it('uses the status at the time of use, not now', () => {
    // ปิดวันนี้ แต่เปิดก่อนวันที่จอง
    expect(
      isClosedDuring(
        [control('CLOSED', '2026-11-30T08:00', '2026-12-02T08:00')],
        ROUND,
      ),
    ).toBe(false);
    // เปิดอยู่วันนี้ แต่ปิดในวันที่จอง
    expect(
      isClosedDuring(
        [control('CLOSED', '2026-12-03T00:00', '2026-12-04T00:00')],
        ROUND,
      ),
    ).toBe(true);
  });

  it('treats a closure without an end as still closed', () => {
    expect(isClosedDuring([control('CLOSED', '2026-11-30T08:00')], ROUND)).toBe(
      true,
    );
  });

  it('finds a closure that starts in the middle of the round', () => {
    expect(
      isClosedDuring(
        [control('CLOSED', '2026-12-03T09:00', '2026-12-03T09:30')],
        ROUND,
      ),
    ).toBe(true);
  });

  it('does not count closures that only touch the edges of the round', () => {
    expect(
      isClosedDuring(
        [
          control('CLOSED', '2026-12-03T03:00', '2026-12-03T07:01'),
          control('CLOSED', '2026-12-03T11:01'),
        ],
        ROUND,
      ),
    ).toBe(false);
  });

  it('uses the control that started last, and reserved slots stay open', () => {
    const closed = control('CLOSED', '2026-11-01T00:00');
    const reserved = control('RESERVED', '2026-12-01T00:00');
    expect(isClosedDuring([closed, reserved], ROUND)).toBe(false);
    // การสงวนจบกลางรอบ: กลับไปใช้รายการเดิมที่ปิดไว้
    expect(
      isClosedDuring(
        [closed, { ...reserved, endsAt: at('2026-12-03T10:00') }],
        ROUND,
      ),
    ).toBe(true);
  });
});
