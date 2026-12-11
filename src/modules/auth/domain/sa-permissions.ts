import type { MatrixRow } from './role-permissions.js';
import { MENU, SUB_MENU } from './role-permissions.js';
import type { RoleName } from './roles.js';

// Master data สิทธิ์ของ SA (Program Specification_YCS พ.ย. 2569) — seed ใช้กับฐานข้อมูลที่ตั้งเอง
// YCSDB มีข้อมูลชุดนี้อยู่แล้ว seed ไม่แตะ

type SaAction = {
  code: string;
  name: string;
  menuId: bigint;
  menuSubId: bigint;
};

// เมนูที่ไม่มีเมนูย่อย
const NO_SUB = 0n;

const action = (
  code: string,
  name: string,
  menuId: bigint,
  menuSubId: bigint = NO_SUB,
): SaAction => ({ code, name, menuId, menuSubId });

const BOOKING_FINE_ACTIONS = [
  action('can_view_booking_fine', 'รายการจอง/ค่าปรับ', MENU.BOOKING_FINE),
  action(
    'can_export_booking_fine',
    'Export รายการจอง/ค่าปรับ',
    MENU.BOOKING_FINE,
  ),
  action('can_print_booking_fine', 'พิมพ์ตั๋ว/ใบเสร็จ', MENU.BOOKING_FINE),
];
const PAYMENT_ACTIONS = [
  action(
    'can_view_payment',
    'รายการรอชำระเงินจอง/ค่าปรับ',
    MENU.PENDING_PAYMENT,
  ),
  action('can_pay_payment', 'ชำระเงินจอง/ค่าปรับ', MENU.PENDING_PAYMENT),
  action('can_print_payment', 'พิมพ์ตั๋ว/ใบเสร็จ', MENU.PENDING_PAYMENT),
];
const CHECK_ACTIONS = [
  action('can_view_check', 'ตรวจสอบลานจอด', MENU.INSPECT),
  action('can_edit_check', 'ปรับสถานะช่องจอด', MENU.INSPECT),
];
const FINE_ENTRY_ACTIONS = [
  action(
    'can_view_fine',
    'รายการบันทึกค่าปรับ',
    MENU.FINE,
    SUB_MENU.FINE_ENTRY,
  ),
  action('can_create_fine', 'บันทึกค่าปรับ', MENU.FINE, SUB_MENU.FINE_ENTRY),
];
const VIEW_BLACKLIST = action(
  'can_view_blacklist',
  'รายการ Blacklist',
  MENU.FINE,
  SUB_MENU.BLACKLIST,
);
const EDIT_BLACKLIST = action(
  'can_edit_blacklist',
  'อนุมัติรายการ Blacklist',
  MENU.FINE,
  SUB_MENU.BLACKLIST,
);
const reportActions = (key: string, name: string, menuSubId: bigint) => [
  action(`can_rp_${key}`, name, MENU.REPORT, menuSubId),
  action(`can_rp_print_${key}`, `พิมพ์${name}`, MENU.REPORT, menuSubId),
  action(`can_rp_export_${key}`, `Export ${name}`, MENU.REPORT, menuSubId),
];
const BOOKING_REPORT_ACTIONS = reportActions(
  'booking',
  'รายงานข้อมูลการจอง',
  SUB_MENU.REPORT_BOOKING,
);
const PAYMENT_REPORT_ACTIONS = reportActions(
  'payment',
  'รายงานสรุปยอดการชำระเงิน',
  SUB_MENU.REPORT_PAYMENT,
);
const FINE_REPORT_ACTIONS = reportActions(
  'fine',
  'รายงานข้อมูลค่าปรับ',
  SUB_MENU.REPORT_FINE,
);
const ALL_REPORT_ACTIONS = [
  ...BOOKING_REPORT_ACTIONS,
  ...PAYMENT_REPORT_ACTIONS,
  ...FINE_REPORT_ACTIONS,
];
const employeeAction = (key: string, name: string) =>
  action(`can_st_${key}_em`, name, MENU.SETTINGS, SUB_MENU.EMPLOYEE);
const customerAction = (key: string, name: string) =>
  action(`can_st_${key}_crm`, name, MENU.SETTINGS, SUB_MENU.CUSTOMER);
const SETTINGS_ACTIONS = [
  employeeAction('view', 'รายชื่อผู้ใช้งาน(พนักงาน)'),
  employeeAction('export', 'Export รายชื่อผู้ใช้งาน(พนักงาน)'),
  employeeAction('add', 'เพิ่มผู้ใช้งาน/จัดการกลุ่มสิทธิ์'),
  employeeAction('edit', 'จัดการกลุ่มสิทธิ์'),
  employeeAction('delete', 'ลบผู้ใช้งานออกจากระบบ'),
  customerAction('view', 'รายชื่อผู้ขอใช้บริการ'),
  customerAction('export', 'Export รายชื่อผู้ขอใช้บริการ'),
  customerAction('edit', 'แก้ไขข้อมูลผู้ขอใช้บริการ'),
  customerAction('delete', 'ลบผู้ใช้งานออกจากระบบ'),
  // ใน YCSDB รายการนี้ใช้รหัสซ้ำ (can_st_view_crm) — ฐานข้อมูลที่ตั้งเองใช้รหัสที่ไม่ซ้ำ
  action(
    'can_st_view_role_permission',
    'สิทธิ์สำหรับกลุ่มผู้ใช้งาน',
    MENU.SETTINGS,
    SUB_MENU.ROLE,
  ),
  action(
    'can_st_edit_role_permission',
    'แก้ไขสิทธิ์สำหรับกลุ่มผู้ใช้งาน',
    MENU.SETTINGS,
    SUB_MENU.ROLE,
  ),
];

// Permission_Actions (32 รายการ)
export const SA_ACTIONS: SaAction[] = [
  ...BOOKING_FINE_ACTIONS,
  ...PAYMENT_ACTIONS,
  ...CHECK_ACTIONS,
  ...FINE_ENTRY_ACTIONS,
  VIEW_BLACKLIST,
  EDIT_BLACKLIST,
  ...ALL_REPORT_ACTIONS,
  ...SETTINGS_ACTIONS,
];

// แถวของ matrix: ระบุเมนูเอง เพราะบางแถวของ SA ใช้ Action ของเมนูอื่น
type SaRow = {
  menuId: bigint;
  menuSubId: bigint | null;
  action: SaAction | null;
};

const menu = (menuId: bigint, menuSubId: bigint | null = null): SaRow => ({
  menuId,
  menuSubId,
  action: null,
});
const actions = (list: SaAction[]): SaRow[] =>
  list.map((item) => ({
    menuId: item.menuId,
    menuSubId: item.menuSubId === NO_SUB ? null : item.menuSubId,
    action: item,
  }));

const CUSTOMER_SERVICE_ROWS = [
  menu(MENU.SCHEDULE),
  menu(MENU.BOOKING),
  menu(MENU.IMPORT),
  ...actions([
    ...BOOKING_FINE_ACTIONS,
    ...PAYMENT_ACTIONS,
    ...ALL_REPORT_ACTIONS,
  ]),
  menu(MENU.DASHBOARD),
  menu(MENU.MANUAL),
];
const GENERAL_ROWS = [
  menu(MENU.SCHEDULE),
  menu(MENU.BOOKING),
  ...actions([...BOOKING_FINE_ACTIONS, ...PAYMENT_ACTIONS]),
  menu(MENU.MANUAL),
];
const OPERATION_ACTIONS = [
  ...CHECK_ACTIONS,
  ...FINE_ENTRY_ACTIONS,
  VIEW_BLACKLIST,
];

const SA_MATRIX: Record<RoleName, SaRow[]> = {
  'General User': GENERAL_ROWS,
  'Admin Staff': CUSTOMER_SERVICE_ROWS,
  'Admin Manager': CUSTOMER_SERVICE_ROWS,
  'Operation Inspector': [
    ...actions([...OPERATION_ACTIONS, ...FINE_REPORT_ACTIONS]),
    menu(MENU.MANUAL),
  ],
  'Operation Manager': [
    ...actions([...OPERATION_ACTIONS, EDIT_BLACKLIST, ...FINE_REPORT_ACTIONS]),
    menu(MENU.MANUAL),
  ],
  'Executive Viewer': [
    ...actions([...BOOKING_REPORT_ACTIONS, ...PAYMENT_REPORT_ACTIONS]),
    // แถว 75–77 ของ SA: เมนูย่อยรายงานค่าปรับ แต่ Action เป็นของเมนูค่าปรับ (คงไว้ให้ตรงข้อมูลจริง)
    ...[...FINE_ENTRY_ACTIONS, VIEW_BLACKLIST].map((item) => ({
      menuId: MENU.REPORT,
      menuSubId: SUB_MENU.REPORT_FINE,
      action: item,
    })),
    menu(MENU.DASHBOARD),
    menu(MENU.MANUAL),
  ],
  'IT Master': [
    ...CUSTOMER_SERVICE_ROWS,
    menu(MENU.INSPECT),
    ...actions([
      ...FINE_ENTRY_ACTIONS,
      VIEW_BLACKLIST,
      EDIT_BLACKLIST,
      ...SETTINGS_ACTIONS,
    ]),
    menu(MENU.SETTINGS, SUB_MENU.MATRIX),
  ],
  // ผู้ขอใช้บริการเข้าสู่ระบบด้วย CRM ไม่ได้ใช้กลุ่มสิทธิ์นี้ — มีไว้ให้ตรงกับ Master data
  CRM: GENERAL_ROWS,
};

export function saRowsOf(name: RoleName): SaRow[] {
  return SA_MATRIX[name];
}

// แถวในรูปที่ permissionsOf อ่าน
export function matrixRowsOf(name: RoleName): MatrixRow[] {
  return SA_MATRIX[name].map((row) => ({
    menuId: row.menuId,
    menuSubId: row.menuSubId,
    action: row.action && {
      actionCode: row.action.code,
      menuId: row.action.menuId,
    },
  }));
}

// เมนูย่อยของ Action (null = เมนูไม่มีเมนูย่อย)
// Permission_Actions ของเมนูตั้งค่าใน YCSDB ไม่ได้ระบุ MenuSubID จึงหาจากรหัส
export function subMenuOf(code: string): bigint | null {
  const found = SA_ACTIONS.find((item) => item.code === code);
  return !found || found.menuSubId === NO_SUB ? null : found.menuSubId;
}
