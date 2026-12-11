import { addDays, diffDays } from '../../../common/service-date.js';
import { slotLabel } from '../../yard/domain/slot-label.js';
import {
  detectDelimiter,
  normalizeDate,
  normalizePhone,
  normalizeTime,
  parseCsv,
  parseImportFile,
  type ImportParseResult,
  type ImportRow,
  type ImportRowError,
} from './import-file.js';

// แบบฟอร์มนำเข้าของ SA (30 พ.ย. 2569) แยกไฟล์ผู้ซื้อ/แรงงาน: 1 แถว = 1 วัน × 1 ช่อง × 1 รอบ
// ลูกค้าเลือกจากชื่อ แล้วเบอร์/บัตรขึ้นเอง (SA แจ้ง 30 พ.ย. 2569): ค้นด้วยเบอร์/บัตร และใช้ชื่อตรวจว่าเป็นคนเดียวกัน
// ช่องสีเทาอื่น (ID ลานจอด, เวลาเริ่มต้น/สิ้นสุด, รอบ, เบอร์เสื้อ, รหัส OnlineOA, เวลาดึง CRM) แก้ในไฟล์ได้ จึงไม่ใช้ —
// ระบบหาจากข้อมูลจริงเอง
export const MAX_TEMPLATE_ROWS = 1000;
// วันแรกถึงวันสุดท้ายของใบจองห่างกันเกินนี้ = พิมพ์ปีผิด
const MAX_SPAN_DAYS = 366;
const REMARK_MAX_LENGTH = 500;

const HEADER = {
  date: ['วันที่จอง'],
  lot: ['ลานจอด'],
  slot: ['เลขที่ช่อง', 'ช่องจอด'],
  time: ['รอบเวลา'],
  name: ['ชื่อสกุล'],
  phone: ['เบอร์โทรศัพท์'],
  card: ['หมายเลขบัตรแรงงาน'],
  type: ['ประเภทลูกค้า'],
  remark: ['หมายเหตุ'],
} as const;
type Field = keyof typeof HEADER;
const REQUIRED: Field[] = ['date', 'lot', 'slot', 'time', 'phone'];
// แถวที่กรอกแล้ว = มีค่าในช่องเหล่านี้อย่างน้อยหนึ่งช่อง (ลำดับและประเภทลูกค้าเติมไว้ล่วงหน้าทุกแถวได้)
const FILLED_BY: Field[] = [
  'date',
  'lot',
  'slot',
  'time',
  'name',
  'phone',
  'card',
];
const TIME_RANGE = /^(\d{1,2}[:.]\d{2})\s*[-–]\s*(\d{1,2}[:.]\d{2})$/;

type Line = {
  line: number;
  date: string;
  time: string;
  endTime: string;
  slotCode: string;
  name: string;
  phone: string;
  laborCardNo: string;
  remark: string;
  scheduleStart: string; // วันที่เริ่มใช้ตารางรอบของวันที่จอง
  errors: ImportRowError[];
};

// อ่านไฟล์นำเข้าทั้งแบบฟอร์มของ SA และแบบเดิม (ดูจากหัวคอลัมน์ "วันที่จอง")
// scheduleStartOn = วันที่เริ่มใช้ตารางรอบของวันนั้น (Catalog)
export function parseImport(
  text: string,
  scheduleStartOn: (date: string) => string,
): ImportParseResult {
  const [header = [], ...body] = parseCsv(text, detectDelimiter(text));
  const names = header.map((name) => name.trim());
  const indexOf = (field: Field) =>
    names.findIndex((name) =>
      (HEADER[field] as readonly string[]).includes(name),
    );
  if (indexOf('date') < 0) return parseImportFile(text);
  if (REQUIRED.some((field) => indexOf(field) < 0)) {
    return { ok: false, error: 'IMPORT_HEADER_INVALID' };
  }

  const userType = indexOf('card') < 0 ? 'BUYER' : 'GREEN_SHIRT';
  const lines = body
    .map((cells, index) => ({
      line: index + 2,
      value: (field: Field) => (cells[indexOf(field)] ?? '').trim(),
    }))
    .filter(({ value }) => FILLED_BY.some((field) => value(field) !== ''));
  if (lines.length > MAX_TEMPLATE_ROWS) {
    return { ok: false, error: 'IMPORT_TOO_MANY_ROWS' };
  }
  return {
    ok: true,
    rows: groupLines(
      lines.map(({ line, value }) =>
        parseLine(line, value, userType, scheduleStartOn),
      ),
      userType,
    ),
  };
}

function parseLine(
  line: number,
  value: (field: Field) => string,
  userType: 'GREEN_SHIRT' | 'BUYER',
  scheduleStartOn: (date: string) => string,
): Line {
  const date = normalizeDate(value('date'));
  const time = TIME_RANGE.exec(value('time'));
  const lot = value('lot');
  const slot = value('slot').toUpperCase();
  const phone = normalizePhone(value('phone'));
  const laborCardNo = value('card').toUpperCase();
  const type = value('type').toLowerCase();

  const errors: ImportRowError[] = [];
  if (phone === '' || (userType === 'GREEN_SHIRT' && laborCardNo === '')) {
    errors.push('IMPORT_CUSTOMER_INCOMPLETE');
  }
  // แถวที่คัดลอกข้ามแบบฟอร์ม (เช่น ผู้ซื้อในไฟล์แรงงาน)
  if (type !== '' && type !== (userType === 'BUYER' ? 'buyer' : 'labor')) {
    errors.push('IMPORT_TYPE_INVALID');
  }
  if (date === null) errors.push('IMPORT_DATE_INVALID');
  if (!time) errors.push('IMPORT_TIME_INVALID');
  if (lot === '') errors.push('IMPORT_LOT_MISSING');
  if (slot === '') errors.push('IMPORT_SLOTS_MISSING');
  return {
    line,
    date: date ?? value('date'),
    time: time ? normalizeTime(time[1]) : value('time'),
    endTime: time ? normalizeTime(time[2]) : '',
    slotCode: lot === '' ? slot : slotLabel(lot, slot),
    name: value('name'),
    phone,
    laborCardNo,
    remark: value('remark').slice(0, REMARK_MAX_LENGTH),
    scheduleStart: date === null ? '' : scheduleStartOn(date),
    errors,
  };
}

// รวมแถวของลูกค้า ลาน ช่อง และรอบเดียวกันเป็นใบจองเดียว แม้วันไม่ติดกัน
// ตารางรอบเปลี่ยนกลางคัน = แยกใบจองตรงวันที่เปลี่ยน (ทั้งระบบถือว่าหนึ่งใบใช้ตารางรอบเดียว)
// แถวที่กรอกผิดหรือซ้ำวันเดิมแยกออกมา ให้หน้าเว็บชี้เลขแถวที่ต้องแก้ได้ตรง
function groupLines(
  lines: Line[],
  userType: 'GREEN_SHIRT' | 'BUYER',
): ImportRow[] {
  const groups = new Map<string, Line[]>();
  const accepted: Line[] = [];
  const rejected: Line[] = [];
  for (const line of lines) {
    if (line.errors.length > 0) {
      rejected.push(line);
      continue;
    }
    const key = JSON.stringify([
      line.phone,
      line.laborCardNo,
      line.slotCode,
      line.time,
      line.endTime,
      line.scheduleStart,
    ]);
    const group = groups.get(key) ?? [];
    if (group.some((item) => item.date === line.date)) {
      rejected.push({ ...line, errors: ['IMPORT_SLOT_TAKEN_IN_FILE'] });
      continue;
    }
    groups.set(key, [...group, line]);
    accepted.push(line);
  }
  const bookings = [...groups.values()].map((group): ImportRow => {
    const row = toRow(group, userType);
    const dates = seriesDates(group[0], accepted);
    return {
      ...row,
      series: { startDate: dates[0], days: dates.length },
      errors: spansTooLong(dates) ? ['IMPORT_DATE_INVALID'] : row.errors,
    };
  });
  return [...bookings, ...rejected.map((line) => toRow([line], userType))].sort(
    (a, b) => a.line - b.line,
  );
}

// วันทั้งหมดของชุดที่ใบจองนี้อยู่ (ลูกค้าและช่องเดียวกัน): วันที่ใช้รอบเดียวกันในตารางเดียวกัน
// รวมกับวันที่ใช้ตารางอื่น แม้เวลาต่างกัน เพราะใบถูกแยกจากการเปลี่ยนเวลาของตลาด
// คนละรอบในตารางเดียวกันไม่นับรวมกัน
function seriesDates(part: Line, lines: Line[]): string[] {
  const dates = lines
    .filter(
      (line) =>
        line.phone === part.phone &&
        line.laborCardNo === part.laborCardNo &&
        line.slotCode === part.slotCode &&
        (line.scheduleStart !== part.scheduleStart ||
          (line.time === part.time && line.endTime === part.endTime)),
    )
    .map((line) => line.date);
  return [...new Set(dates)].sort();
}

const spansTooLong = (dates: string[]) =>
  diffDays(dates[0], dates[dates.length - 1]) > MAX_SPAN_DAYS;

function toRow(group: Line[], userType: 'GREEN_SHIRT' | 'BUYER'): ImportRow {
  const [first] = group;
  const dates = group.map((item) => item.date).sort();
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const errors = [...first.errors];
  const skipDates: string[] = [];
  if (group.length > 1) {
    if (spansTooLong(dates)) {
      errors.push('IMPORT_DATE_INVALID');
    } else {
      const booked = new Set(dates);
      for (
        let date = addDays(startDate, 1);
        date < endDate;
        date = addDays(date, 1)
      ) {
        if (!booked.has(date)) skipDates.push(date);
      }
    }
  }
  return {
    line: first.line,
    lines: group.map((item) => item.line),
    userType,
    phone: first.phone,
    laborCardNo: first.laborCardNo,
    startDate,
    endDate,
    startTime: first.time,
    endTime: first.endTime,
    roundCount: 1,
    slotCodes: first.slotCode === '' ? [] : [first.slotCode],
    skipDates,
    remarks: Object.fromEntries(
      group
        .filter((item) => item.remark !== '')
        .map((item) => [item.date, item.remark]),
    ),
    names: [...new Set(group.map((item) => item.name))].filter(
      (name) => name !== '',
    ),
    errors,
  };
}
