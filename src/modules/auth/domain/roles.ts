import type { Department } from './permissions.js';

// กลุ่มสิทธิ์ตาม Master data ของ SA (ตาราง Roles) เรียงตาม RoleID — สิทธิ์ของแต่ละกลุ่มอยู่ที่ sa-permissions.ts
export const ROLE_NAMES = [
  'General User',
  'Admin Staff',
  'Admin Manager',
  'Operation Inspector',
  'Operation Manager',
  'Executive Viewer',
  'IT Master',
  'CRM',
] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

// กลุ่มของผู้ขอใช้บริการ: เข้าสู่ระบบด้วย CRM สิทธิ์กำหนดในระบบ (CUSTOMER_PERMISSIONS)
// ไม่ใช่กลุ่มของพนักงาน จึงให้พนักงานหรือแก้สิทธิ์ไม่ได้
export const CUSTOMER_ROLE: RoleName = 'CRM';

const ROLE_DEPARTMENT: Partial<Record<string, Department>> = {
  'Admin Staff': 'CUSTOMER_SERVICE',
  'Admin Manager': 'CUSTOMER_SERVICE',
  'IT Master': 'IT',
  'Operation Inspector': 'YARD_MANAGEMENT',
  'Operation Manager': 'YARD_MANAGEMENT',
};

// ฝ่ายที่หน้าเว็บใช้เลือกหน้าแรก: กลุ่มแรกที่ผูกกับฝ่าย, ไม่มี = OTHER
export function departmentOfRoles(roleNames: string[]): Department {
  for (const name of roleNames) {
    const department = ROLE_DEPARTMENT[name];
    if (department) return department;
  }
  return 'OTHER';
}
