// ข้อ 2 ฟังก์ชันตั้งค่าระบบ (ฝ่าย IT) และข้อ 7 รหัสเริ่มต้นของธุรกรรม
// ค่าที่ยังไม่เคยบันทึกในฐานข้อมูลใช้ค่าตั้งต้นจาก env
export type Settings = {
  // รหัสนำหน้าธุรกรรม: ตั้งที่เซิร์ฟเวอร์ (env TRANSACTION_PREFIX) — DDL ของ SA ไม่มีตารางเก็บข้อความตั้งค่า
  transactionPrefix: string;
  qrTtlMinutes: number;
  finePaymentDays: number;
  notifyBeforeMinutes: number;
  // อัตราค่าปรับจอดเกินเวลา (บาทต่อรอบที่เกินต่อช่อง) = FineRate (OVERTIME) ที่ใช้อยู่
  fineRatePerRound: number;
};

// ค่าที่แก้ได้จากหน้าตั้งค่า (ตัวเลขทั้งหมด)
export type SettingKey = Exclude<keyof Settings, 'transactionPrefix'>;

export const SETTING_KEYS: SettingKey[] = [
  'qrTtlMinutes',
  'finePaymentDays',
  'notifyBeforeMinutes',
  'fineRatePerRound',
];

// ช่วงค่าที่ยอมรับ
export const NUMBER_LIMITS: Record<SettingKey, { min: number; max: number }> = {
  qrTtlMinutes: { min: 1, max: 60 },
  finePaymentDays: { min: 1, max: 90 },
  notifyBeforeMinutes: { min: 1, max: 120 },
  fineRatePerRound: { min: 1, max: 100000 },
};

function isValid(key: SettingKey, value: string): boolean {
  const number = Number(value);
  const { min, max } = NUMBER_LIMITS[key];
  return Number.isInteger(number) && number >= min && number <= max;
}

// รวมค่าที่บันทึกไว้ทับค่าตั้งต้น — แถวที่ไม่รู้จักหรือค่าผิดรูปแบบถูกข้าม (ใช้ค่าตั้งต้นแทน)
export function mergeSettings(
  defaults: Settings,
  rows: { key: string; value: string }[],
): Settings {
  const merged = { ...defaults };
  for (const { key, value } of rows) {
    if (!SETTING_KEYS.includes(key as SettingKey)) continue;
    const settingKey = key as SettingKey;
    if (isValid(settingKey, value)) merged[settingKey] = Number(value);
  }
  return merged;
}
