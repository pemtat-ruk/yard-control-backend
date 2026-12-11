import type { CrmListedCustomer } from '../../crm/crm.client.js';

// ลูกค้าหนึ่งคนในรายชื่อของแบบฟอร์ม Excel — label = ข้อความที่เลือกในคอลัมน์ "ชื่อสกุล" (ไม่ซ้ำกันทั้งไฟล์)
export type TemplateCustomer = Omit<CrmListedCustomer, 'fullName'> & {
  label: string;
};

const NAME_MAX_LENGTH = 150;
const PHONE_TAIL = 4;
const VALID_PHONE = /^0\d{8,9}$/;

// * ? ~ เป็นอักขระพิเศษของ MATCH ใน Excel: ถ้าอยู่ในชื่อจะไปจับคู่กับคนอื่นได้
function tidy(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\p{C}*?~]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const cleanName = (name: string) => tidy(tidy(name).slice(0, NAME_MAX_LENGTH));

// Excel ไม่แยกตัวพิมพ์เล็ก/ใหญ่
const compareKey = (text: string) => tidy(text).toLowerCase();

// Excel หาข้อมูลจากชื่อแล้วได้คนแรกที่ตรง ชื่อซ้ำจึงต้องต่อท้ายด้วยเลขท้ายเบอร์ → เบอร์เต็ม → บัตรแรงงาน จนไม่ซ้ำ
// ชื่อที่ไม่ซ้ำใช้ชื่อเปล่าตามแบบของ SA [ถาม SA: รูปแบบของชื่อซ้ำ]
const SUFFIXES: ((customer: CrmListedCustomer) => string | null)[] = [
  () => '',
  (customer) => customer.phone.slice(-PHONE_TAIL),
  (customer) => customer.phone,
  (customer) => customer.laborCardNo,
];

export function labelCustomers(
  customers: CrmListedCustomer[],
): TemplateCustomer[] {
  const result: TemplateCustomer[] = [];
  const used = new Set<string>();
  let left = customers.filter(
    (customer) =>
      VALID_PHONE.test(customer.phone) && cleanName(customer.fullName) !== '',
  );
  for (const suffixOf of SUFFIXES) {
    const labelled = left.map((customer) => {
      const suffix = suffixOf(customer);
      const name = cleanName(customer.fullName);
      const label = suffix ? `${name} (${suffix})` : name;
      return { customer, label, key: compareKey(label), skip: suffix === null };
    });
    const counts = new Map<string, number>();
    for (const { key } of labelled) counts.set(key, (counts.get(key) ?? 0) + 1);
    left = [];
    for (const { customer, label, key, skip } of labelled) {
      if (skip || used.has(key) || counts.get(key) !== 1) {
        left.push(customer);
        continue;
      }
      const { fullName: _fullName, ...rest } = customer;
      result.push({ ...rest, label });
    }
    // จองชื่อหลังจบรอบ: คนในรอบเดียวกันที่ซ้ำกันไม่มีใครได้ชื่อนั้น แต่ชื่อนั้นต้องไม่ถูกใช้ในรอบถัดไปด้วย
    for (const { key } of labelled) used.add(key);
  }
  // ที่เหลือแยกกันไม่ออกจริงๆ: ไม่ใส่ในไฟล์ ดีกว่าให้เลือกแล้วได้อีกคน
  return result.sort((a, b) => a.label.localeCompare(b.label, 'th'));
}

const LABEL_SUFFIX = /^(.*\S)\s*\(([^()]+)\)$/;

// ชื่อในไฟล์เป็นของลูกค้าคนนี้จริงไหม (ช่องเบอร์/บัตรแก้เองได้ และสูตรอาจค้างค่าเก่า — กันจองผิดคน)
// มีเลขต่อท้ายชื่อ = ต้องตรงกับเบอร์หรือบัตรด้วย เพราะเป็นตัวแยกคนที่ชื่อเดียวกัน
export function isSameCustomer(
  label: string,
  customer: { name: string; phone: string; laborCardNo: string },
): boolean {
  const name = compareKey(cleanName(customer.name));
  if (compareKey(label) === name) return true;
  const match = LABEL_SUFFIX.exec(tidy(label));
  if (!match || compareKey(match[1]) !== name) return false;
  const suffix = match[2].toUpperCase();
  return (
    suffix === customer.phone ||
    suffix === customer.phone.slice(-PHONE_TAIL) ||
    (customer.laborCardNo !== '' &&
      suffix === customer.laborCardNo.toUpperCase())
  );
}
