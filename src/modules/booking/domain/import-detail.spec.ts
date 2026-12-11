import { importDetailUsages } from './import-detail.js';
import { DEFAULT_SCHEDULE, expandRounds } from './rounds.js';

const slot = (code: string) => ({
  code,
  lotId: 5,
  lot: { name: 'อาคารจอด 4' },
});

describe('importDetailUsages', () => {
  it('writes one row per day, round and slot, leaving out skipped days', () => {
    const keys = expandRounds(
      {
        startDate: '2026-12-01',
        endDate: '2026-12-03',
        startRound: 0,
        roundCount: 2,
        skipDates: ['2026-12-02'],
      },
      DEFAULT_SCHEDULE,
    );
    const rows = importDetailUsages(
      keys,
      [slot('1'), slot('2')],
      DEFAULT_SCHEDULE,
    );
    expect(rows).toHaveLength(2 * 2 * 2);
    expect(new Set(rows.map((row) => row.serviceDate))).toEqual(
      new Set(['2026-12-01', '2026-12-03']),
    );
    expect(rows[0]).toEqual({
      serviceDate: '2026-12-01',
      lotId: 5,
      lotName: 'อาคารจอด 4',
      slotCode: '1',
      round: '07:01-11:00',
      roundSequence: 1,
      startTime: new Date('1970-01-01T07:01:00Z'),
      endTime: new Date('1970-01-01T11:00:00Z'),
    });
  });

  it('keeps the wrapped end time of the round that crosses midnight', () => {
    const [row] = importDetailUsages(
      [{ serviceDate: '2026-12-01', roundIndex: 4 }],
      [slot('1')],
      DEFAULT_SCHEDULE,
    );
    expect(row).toMatchObject({
      round: '23:01-03:00',
      roundSequence: 5,
      startTime: new Date('1970-01-01T23:01:00Z'),
      endTime: new Date('1970-01-01T03:00:00Z'),
    });
  });
});
