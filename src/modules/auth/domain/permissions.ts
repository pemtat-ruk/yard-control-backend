// ข้อ 2: สิทธิ์การใช้งานแต่ละฟังก์ชัน — พนักงานได้สิทธิ์ตามกลุ่มสิทธิ์ (Roles → Role_Permission_Matrix → Permission_Actions)
// รหัสในฐานข้อมูลเป็นของ SA (can_*) แปลงเป็นสิทธิ์เหล่านี้ที่ role-permissions.ts ที่เดียว
export type Permission =
  | 'BOOKING_CREATE_SELF'
  | 'BOOKING_SCHEDULE_VIEW' // ตารางการจองของทั้งลาน
  | 'BOOKING_CREATE_ON_BEHALF'
  | 'BOOKING_IMPORT_LONG_TERM'
  // รายการจอง/ค่าปรับ
  | 'BOOKING_VIEW'
  | 'BOOKING_EXPORT'
  | 'BOOKING_PRINT'
  // รายการรอชำระเงิน
  | 'PAYMENT_VIEW'
  | 'PAYMENT_PAY'
  // ตรวจสอบลานจอด
  | 'SLOT_INSPECT'
  | 'SLOT_STATUS_EDIT'
  // ค่าปรับ
  | 'FINE_VIEW'
  | 'FINE_CREATE'
  | 'BLACKLIST_VIEW'
  | 'BLACKLIST_EDIT'
  // รายงานและแดชบอร์ด
  | 'REPORT_BOOKING_VIEW'
  | 'REPORT_BOOKING_PRINT'
  | 'REPORT_BOOKING_EXPORT'
  | 'REPORT_PAYMENT_VIEW'
  | 'REPORT_PAYMENT_PRINT'
  | 'REPORT_PAYMENT_EXPORT'
  | 'REPORT_FINE_VIEW'
  | 'REPORT_FINE_PRINT'
  | 'REPORT_FINE_EXPORT'
  | 'DASHBOARD_VIEW'
  // ตั้งค่าระบบ
  | 'USER_VIEW'
  | 'USER_EXPORT'
  | 'USER_ADD'
  | 'USER_EDIT'
  | 'USER_DELETE'
  | 'CUSTOMER_VIEW'
  | 'CUSTOMER_EXPORT'
  | 'CUSTOMER_EDIT'
  | 'CUSTOMER_DELETE'
  | 'ROLE_VIEW'
  | 'ROLE_EDIT'
  | 'LAYOUT_TOGGLE'
  | 'LAYOUT_EDIT'
  | 'PRICING_MANAGE'
  | 'SETTINGS_MANAGE';

// ฝ่ายที่หน้าเว็บใช้เลือกหน้าแรกและเมนู — คิดจากกลุ่มสิทธิ์ของพนักงาน
export type Department =
  'CUSTOMER_SERVICE' | 'IT' | 'YARD_MANAGEMENT' | 'OTHER';

export type UserType = 'EMPLOYEE' | 'GREEN_SHIRT' | 'BUYER';

// ผู้ขอใช้บริการทุกคนจองให้ตัวเองได้ (ไม่มีกลุ่มสิทธิ์ใน Accounts_Roles)
// และดู/ชำระ/พิมพ์ได้เฉพาะของตนเอง — ตรวจเจ้าของรายการที่ record-access.ts
export const CUSTOMER_PERMISSIONS: Permission[] = ['BOOKING_CREATE_SELF'];

export type SessionUser = { permissions: ReadonlyArray<Permission> };

// มีอย่างน้อยหนึ่งสิทธิ์ในรายการ
export function hasPermission(
  user: SessionUser,
  ...anyOf: Permission[]
): boolean {
  return anyOf.some((permission) => user.permissions.includes(permission));
}
