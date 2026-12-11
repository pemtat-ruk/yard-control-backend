import type { Permission } from './permissions.js';

// แถวของ Role_Permission_Matrix: ActionID ว่างได้ = สิทธิ์ทั้งเมนู (หรือเมนูย่อย) ตามข้อมูลของ SA
export type MatrixRow = {
  menuId: bigint | null;
  menuSubId: bigint | null;
  action: { actionCode: string; menuId: bigint | null } | null;
};

// คอลัมน์ที่ permissionsOf ใช้ — ทุกที่ที่อ่านสิทธิ์จากฐานข้อมูลใช้ select นี้
export const MATRIX_SELECT = {
  menuId: true,
  menuSubId: true,
  action: { select: { actionCode: true, menuId: true } },
} as const;

// MenuID / MenuSubID ตาม Master data ของ SA (Program Specification_YCS พ.ย. 2569)
export const MENU = {
  SCHEDULE: 1n, // ตารางการจอง
  BOOKING: 2n, // จองช่องจอด
  IMPORT: 3n, // นำเข้าข้อมูลจอง (ลูกค้าประจำ)
  BOOKING_FINE: 4n, // รายการจอง/ค่าปรับ
  PENDING_PAYMENT: 5n, // รายการรอชำระเงิน
  INSPECT: 6n, // ตรวจสอบลานจอด
  FINE: 7n, // ค่าปรับ
  REPORT: 8n, // รายงาน
  DASHBOARD: 9n, // แดชบอร์ด
  MANUAL: 10n, // คู่มือการใช้งาน — ทุกคนเปิดได้
  SETTINGS: 11n, // ตั้งค่าระบบ
} as const;
export const SUB_MENU = {
  FINE_ENTRY: 1n,
  BLACKLIST: 2n,
  REPORT_BOOKING: 3n,
  REPORT_PAYMENT: 4n,
  REPORT_FINE: 5n,
  EMPLOYEE: 6n,
  CUSTOMER: 7n,
  ROLE: 8n,
  MATRIX: 9n,
} as const;

// SA ใช้รหัสนี้ซ้ำ 2 รายการ: 27 ดูรายชื่อผู้ขอใช้บริการ และ 31 ดูสิทธิ์ของกลุ่ม — แยกด้วยเมนูย่อยของแถว
export const DUPLICATE_VIEW_CODE = 'can_st_view_crm';

// ผัง ราคา และค่าระบบไม่มีรหัสของตัวเองใน Permission_Actions จึงให้เฉพาะผู้ที่แก้สิทธิ์ของกลุ่มได้
// (มอบสิทธิ์ให้ตัวเองได้อยู่แล้ว) — คนที่ดูรายชื่อได้อย่างเดียวต้องแก้ราคาไม่ได้
const SYSTEM_PERMISSIONS: Permission[] = [
  'SETTINGS_MANAGE',
  'LAYOUT_TOGGLE',
  'LAYOUT_EDIT',
  'PRICING_MANAGE',
];

// ActionCode ของ SA (Permission_Actions) — รหัสที่ไม่อยู่ในนี้ไม่ให้สิทธิ์อะไร
const ACTION_PERMISSIONS = new Map<string, Permission[]>([
  ['can_view_booking_fine', ['BOOKING_VIEW']],
  ['can_export_booking_fine', ['BOOKING_EXPORT']],
  ['can_print_booking_fine', ['BOOKING_PRINT']],
  ['can_view_payment', ['PAYMENT_VIEW']],
  ['can_pay_payment', ['PAYMENT_PAY']],
  // ตั๋ว/ใบเสร็จใบเดียวกับเมนูรายการจอง
  ['can_print_payment', ['BOOKING_PRINT']],
  ['can_view_check', ['SLOT_INSPECT']],
  ['can_edit_check', ['SLOT_STATUS_EDIT']],
  ['can_view_fine', ['FINE_VIEW']],
  ['can_create_fine', ['FINE_CREATE']],
  ['can_view_blacklist', ['BLACKLIST_VIEW']],
  ['can_edit_blacklist', ['BLACKLIST_EDIT']],
  ['can_rp_booking', ['REPORT_BOOKING_VIEW']],
  ['can_rp_print_booking', ['REPORT_BOOKING_PRINT']],
  ['can_rp_export_booking', ['REPORT_BOOKING_EXPORT']],
  ['can_rp_payment', ['REPORT_PAYMENT_VIEW']],
  ['can_rp_print_payment', ['REPORT_PAYMENT_PRINT']],
  ['can_rp_export_payment', ['REPORT_PAYMENT_EXPORT']],
  ['can_rp_fine', ['REPORT_FINE_VIEW']],
  ['can_rp_print_fine', ['REPORT_FINE_PRINT']],
  ['can_rp_export_fine', ['REPORT_FINE_EXPORT']],
  ['can_st_view_em', ['USER_VIEW']],
  ['can_st_export_em', ['USER_EXPORT']],
  ['can_st_add_em', ['USER_ADD']],
  ['can_st_edit_em', ['USER_EDIT']],
  ['can_st_delete_em', ['USER_DELETE']],
  [DUPLICATE_VIEW_CODE, ['CUSTOMER_VIEW']],
  ['can_st_export_crm', ['CUSTOMER_EXPORT']],
  ['can_st_edit_crm', ['CUSTOMER_EDIT']],
  ['can_st_delete_crm', ['CUSTOMER_DELETE']],
  ['can_st_view_role_permission', ['ROLE_VIEW']],
  ['can_st_edit_role_permission', ['ROLE_EDIT', ...SYSTEM_PERMISSIONS]],
]);

// แถวของเมนูย่อยที่ไม่ระบุ Action = ดูเมนูย่อยนั้นได้อย่างเดียว
const SUB_MENU_VIEW = new Map<bigint, Permission[]>([
  [SUB_MENU.FINE_ENTRY, ['FINE_VIEW']],
  [SUB_MENU.BLACKLIST, ['BLACKLIST_VIEW']],
  [SUB_MENU.REPORT_BOOKING, ['REPORT_BOOKING_VIEW']],
  [SUB_MENU.REPORT_PAYMENT, ['REPORT_PAYMENT_VIEW']],
  [SUB_MENU.REPORT_FINE, ['REPORT_FINE_VIEW']],
  [SUB_MENU.EMPLOYEE, ['USER_VIEW']],
  [SUB_MENU.CUSTOMER, ['CUSTOMER_VIEW']],
  [SUB_MENU.ROLE, ['ROLE_VIEW']],
  [SUB_MENU.MATRIX, ['ROLE_VIEW']],
]);

// แถวที่ไม่ระบุทั้งเมนูย่อยและ Action = ทั้งเมนู
// เมนูที่แบ่งเป็นเมนูย่อย (ค่าปรับ รายงาน ตั้งค่าระบบ) แถวแบบนี้แค่เปิดเมนู สิทธิ์จริงอยู่ที่แถวของเมนูย่อย
const MENU_PERMISSIONS = new Map<bigint, Permission[]>([
  [MENU.SCHEDULE, ['BOOKING_SCHEDULE_VIEW']],
  [MENU.BOOKING, ['BOOKING_CREATE_ON_BEHALF']],
  [MENU.IMPORT, ['BOOKING_IMPORT_LONG_TERM']],
  [MENU.BOOKING_FINE, ['BOOKING_VIEW', 'BOOKING_EXPORT', 'BOOKING_PRINT']],
  [MENU.PENDING_PAYMENT, ['PAYMENT_VIEW', 'PAYMENT_PAY', 'BOOKING_PRINT']],
  // IT Master ของ SA ได้เมนูนี้แบบไม่ระบุ Action
  [MENU.INSPECT, ['SLOT_INSPECT', 'SLOT_STATUS_EDIT']],
  [MENU.DASHBOARD, ['DASHBOARD_VIEW']],
]);

function rowPermissions(row: MatrixRow): Permission[] {
  const { menuId, menuSubId, action } = row;
  const subMenuView =
    menuSubId === null ? [] : (SUB_MENU_VIEW.get(menuSubId) ?? []);
  if (action === null) {
    if (menuSubId !== null) return subMenuView;
    return menuId === null ? [] : (MENU_PERMISSIONS.get(menuId) ?? []);
  }
  // Action เป็นของเมนูอื่น (ผู้บริหาร: แถวรายงานค่าปรับแต่ใช้ Action บันทึกค่าปรับ/Blacklist)
  // ยึดเมนูย่อยของแถวและให้แค่ดู — ข้อมูลที่ขัดกันต้องไม่กลายเป็นสิทธิ์แก้ไข
  const otherMenu =
    menuId !== null && action.menuId !== null && action.menuId !== menuId;
  if (otherMenu) return subMenuView;
  if (
    action.actionCode === DUPLICATE_VIEW_CODE &&
    menuSubId === SUB_MENU.ROLE
  ) {
    return ['ROLE_VIEW'];
  }
  return ACTION_PERMISSIONS.get(action.actionCode) ?? [];
}

// สิทธิ์ของพนักงานจากแถว matrix ของทุกกลุ่มที่มี
// เอกสาร Matrix กับข้อมูล Role_Permission_Matrix ขัดกันบางจุด — ยึดข้อมูลในตาราง ฝ่าย IT แก้ได้ที่หน้าสิทธิ์ของกลุ่ม
export function permissionsOf(rows: MatrixRow[]): Permission[] {
  return [...new Set(rows.flatMap(rowPermissions))];
}
