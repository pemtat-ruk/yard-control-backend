import { MAX_TEMPLATE_ROWS, parseImport } from './import-template.js';

// หัวคอลัมน์ตามแบบฟอร์มของ SA
const BUYER =
  'ลำดับ,ประเภทลูกค้า,วันที่จอง,ID ลานจอด,ลานจอด,เลขที่ช่อง,รอบเวลา,เวลาเริ่มต้น,เวลาสิ้นสุด,รอบ,ชื่อสกุล,เบอร์โทรศัพท์,UserCodeOnlineOA_DMP,UserCodeOnlineOA_INSE,หมายเหตุ,วันเวลาดึงข้อมูลระบบCRM';
const LABOR =
  'ลำดับ,ประเภทลูกค้า,วันที่จอง,ID ลานจอด,ลานจอด,ช่องจอด,รอบเวลา,เวลาเริ่มต้น,เวลาสิ้นสุด,รอบ,ชื่อสกุล,หมายเลขบัตรแรงงาน,เบอร์โทรศัพท์,เบอร์เสื้อ,หมายเหตุ,วันเวลาดึงข้อมูลระบบCRM,';

const buyer = (date: string, over: Partial<Record<string, string>> = {}) =>
  [
    '',
    over.type ?? 'Buyer',
    date,
    '99',
    over.lot ?? 'อาคารจอด 5',
    over.slot ?? '12',
    over.time ?? '11.01 - 15.00',
    '',
    '',
    'รอบที่ 9',
    'ชื่อในไฟล์',
    over.phone ?? '0800000001',
    'X',
    'Y',
    over.remark ?? '',
    '',
  ].join(',');

function rowsOf(
  text: string,
  scheduleStartOn = (_date: string) => '2026-01-01',
) {
  const result = parseImport(text, scheduleStartOn);
  if (!result.ok) throw new Error(result.error);
  return result.rows;
}

describe('SA import template', () => {
  it('merges the days of one customer, slot and round, even when they are apart', () => {
    const rows = rowsOf(
      [
        BUYER,
        buyer('2026-12-05', { remark: 'วันสุดท้าย' }),
        buyer('2/12/2569'),
        buyer('2026-12-03'),
      ].join('\r\n'),
    );
    expect(rows).toEqual([
      {
        line: 2,
        lines: [2, 3, 4],
        userType: 'BUYER',
        phone: '0800000001',
        laborCardNo: '',
        startDate: '2026-12-02',
        endDate: '2026-12-05',
        startTime: '11:01',
        endTime: '15:00',
        roundCount: 1,
        slotCodes: ['อาคารจอด 5 · 12'],
        skipDates: ['2026-12-04'],
        remarks: { '2026-12-05': 'วันสุดท้าย' },
        names: ['ชื่อในไฟล์'],
        series: { startDate: '2026-12-02', days: 3 },
        errors: [],
      },
    ]);
  });

  it('keeps another slot, round, lot or customer as its own booking', () => {
    const rows = rowsOf(
      [
        BUYER,
        buyer('2026-12-02'),
        buyer('2026-12-02', { slot: '13' }),
        buyer('2026-12-02', { time: '15.01 - 19.00' }),
        buyer('2026-12-02', { lot: 'อาคารจอด 4' }),
        buyer('2026-12-02', { phone: '800000002' }),
      ].join('\n'),
    );
    expect(rows).toHaveLength(5);
    expect(rows[4].phone).toBe('0800000002');
  });

  it('reads the labor file and needs both the card and the phone', () => {
    const rows = rowsOf(
      [
        LABOR,
        ',Labor,2026-12-02,2,อาคารจอด 5,1,11.01 - 15.00,,,,,cg000001,0800000002,86,,,',
        ',Labor,2026-12-02,2,อาคารจอด 5,2,11.01 - 15.00,,,,,,0800000002,86,,,',
      ].join('\n'),
    );
    expect(rows[0]).toMatchObject({
      userType: 'GREEN_SHIRT',
      laborCardNo: 'CG000001',
      errors: [],
    });
    expect(rows[1].errors).toEqual(['IMPORT_CUSTOMER_INCOMPLETE']);
  });

  it('skips rows that only have the prefilled type, keeping the sheet row numbers', () => {
    const rows = rowsOf(
      [BUYER, '1,Buyer,,,,,,,,,,,,,,', ',,,,', buyer('2026-12-02')].join('\n'),
    );
    expect(rows.map((row) => row.line)).toEqual([4]);
  });

  it('points at the row that is wrong, repeated or from the other file', () => {
    const rows = rowsOf(
      [
        BUYER,
        buyer('2026-12-02'),
        buyer('2026-12-02'),
        buyer('31/02/2026', { time: 'เช้า', slot: '' }),
        buyer('2026-12-03', { type: 'Labor' }),
      ].join('\n'),
    );
    expect(rows.map((row) => [row.line, row.errors])).toEqual([
      [2, []],
      [3, ['IMPORT_SLOT_TAKEN_IN_FILE']],
      [
        4,
        ['IMPORT_DATE_INVALID', 'IMPORT_TIME_INVALID', 'IMPORT_SLOTS_MISSING'],
      ],
      [5, ['IMPORT_TYPE_INVALID']],
    ]);
  });

  it('rejects a mistyped year instead of skipping decades of days', () => {
    const [row] = rowsOf(
      [BUYER, buyer('2026-12-02'), buyer('2126-12-03')].join('\n'),
    );
    expect(row.errors).toEqual(['IMPORT_DATE_INVALID']);
    expect(row.skipDates).toEqual([]);
  });

  it('limits the rows and requires the template columns', () => {
    const tooMany = [
      BUYER,
      ...Array.from({ length: MAX_TEMPLATE_ROWS + 1 }, () =>
        buyer('2026-12-02'),
      ),
    ].join('\n');
    expect(parseImport(tooMany, () => '')).toEqual({
      ok: false,
      error: 'IMPORT_TOO_MANY_ROWS',
    });
    expect(parseImport('วันที่จอง,ลานจอด\n2026-12-02,A', () => '')).toEqual({
      ok: false,
      error: 'IMPORT_HEADER_INVALID',
    });
  });

  it('still reads the previous template', () => {
    const [row] = rowsOf(
      'phone,start_date,end_date,start_time,rounds,lot,slots\n0800000001,2026-12-02,2026-12-04,07:01,2,อาคารจอด 5,1 2',
    );
    expect(row).toMatchObject({ line: 2, roundCount: 2 });
    expect(row.endTime).toBeUndefined();
    expect(row.userType).toBe('BUYER');
  });

  it('needs a phone in the previous template too, because CRM is checked with it', () => {
    const [row] = rowsOf(
      'phone,labor_card_no,start_date,end_date,start_time,rounds,lot,slots\n,LB9001,2026-12-02,2026-12-04,07:01,2,อาคารจอด 5,1',
    );
    expect(row.errors).toEqual(['IMPORT_CUSTOMER_INCOMPLETE']);
  });

  it('splits a booking on the day the round schedule changes', () => {
    const rows = rowsOf(
      [
        BUYER,
        buyer('2026-12-02'),
        buyer('2026-12-03'),
        buyer('2026-12-04'),
      ].join('\n'),
      (date) => (date < '2026-12-04' ? '2026-01-01' : '2026-12-04'),
    );
    const series = { startDate: '2026-12-02', days: 3 };
    expect(rows).toMatchObject([
      {
        lines: [2, 3],
        startDate: '2026-12-02',
        endDate: '2026-12-03',
        skipDates: [],
        series,
      },
      {
        lines: [4],
        startDate: '2026-12-04',
        endDate: '2026-12-04',
        skipDates: [],
        series,
      },
    ]);
  });

  describe('days counted together when the round schedule changes', () => {
    // ตั้งแต่ 4 ธ.ค. เวลาของรอบเปลี่ยน
    const startOn = (date: string) =>
      date < '2026-12-04' ? '2026-01-01' : '2026-12-04';
    const OLD = '07.01 - 11.00';
    const NEW = '08.01 - 12.00';
    const seriesOf = (...lines: string[]) =>
      rowsOf([BUYER, ...lines].join('\n'), startOn).map((row) => [
        row.lines,
        row.series?.startDate,
        row.series?.days,
      ]);

    it('counts both sides even when the time is different', () => {
      expect(
        seriesOf(
          buyer('2026-12-02', { time: OLD }),
          buyer('2026-12-03', { time: OLD }),
          buyer('2026-12-04', { time: NEW }),
        ),
      ).toEqual([
        [[2, 3], '2026-12-02', 3],
        [[4], '2026-12-02', 3],
      ]);
    });

    it('does not count another slot or another customer', () => {
      expect(
        seriesOf(
          buyer('2026-12-03', { time: OLD }),
          buyer('2026-12-04', { time: NEW, slot: '13' }),
          buyer('2026-12-04', { time: NEW, phone: '0800000002' }),
        ),
      ).toEqual([
        [[2], '2026-12-03', 1],
        [[3], '2026-12-04', 1],
        [[4], '2026-12-04', 1],
      ]);
    });

    it('does not count two different rounds of the same schedule', () => {
      expect(
        seriesOf(
          buyer('2026-12-02', { time: OLD }),
          buyer('2026-12-03', { time: '11.01 - 15.00' }),
        ),
      ).toEqual([
        [[2], '2026-12-02', 1],
        [[3], '2026-12-03', 1],
      ]);
    });

    it('finds a wrong year on the other side of the change', () => {
      const rows = rowsOf(
        [
          BUYER,
          buyer('2026-12-03', { time: OLD }),
          buyer('2027-12-05', { time: NEW }),
        ].join('\n'),
        startOn,
      );
      expect(rows.map((row) => row.errors)).toEqual([
        ['IMPORT_DATE_INVALID'],
        ['IMPORT_DATE_INVALID'],
      ]);
    });
  });
});
