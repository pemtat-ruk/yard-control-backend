import { firstDueDates, fromDueColumns, toDueColumns } from './due.js';

describe('due date and time columns', () => {
  it('stores the Thai date and time and reads the same instant back', () => {
    // 2026-11-10 00:00 เวลาไทย
    const instant = new Date('2026-11-09T17:00:00Z');
    const columns = toDueColumns(instant);
    expect(columns.dueDate.toISOString().slice(0, 10)).toBe('2026-11-10');
    expect(columns.dueTime.toISOString().slice(11, 19)).toBe('00:00:00');
    expect(fromDueColumns(columns.dueDate, columns.dueTime)).toEqual(instant);
  });
});

describe('days that must be paid first', () => {
  const day = (date: string, dueAt: string) => ({
    date,
    dueAt: new Date(dueAt),
  });

  it('is the day with the earliest due time, whatever the order', () => {
    expect(
      firstDueDates([
        day('2026-12-05', '2026-12-04T17:00:00Z'),
        day('2026-12-03', '2026-12-02T17:00:00Z'),
        day('2026-12-04', '2026-12-03T17:00:00Z'),
      ]),
    ).toEqual(['2026-12-03']);
  });

  it('is every day that shares the earliest due time', () => {
    const dueAt = '2026-12-02T17:00:00Z';
    expect(
      firstDueDates([day('2026-12-03', dueAt), day('2026-12-04', dueAt)]),
    ).toEqual(['2026-12-03', '2026-12-04']);
  });
});
