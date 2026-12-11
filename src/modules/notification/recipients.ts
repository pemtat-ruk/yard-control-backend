import type { PrismaClient } from '@prisma/client';
import { isEmployeeActive } from '../auth/domain/employee-status.js';
import {
  MATRIX_SELECT,
  permissionsOf,
} from '../auth/domain/role-permissions.js';
import type { Permission } from '../auth/domain/permissions.js';
import { notiTypeOf, type NotificationType } from './notification-log.js';

// พนักงานที่ได้รับแจ้งเตือนชนิดหนึ่ง: กลุ่มสิทธิ์ที่ตั้งไว้ใน NotificationSettingRole (ตารางของ SA)
// ยังไม่ได้ตั้ง = กลุ่มที่ fallback เลือก — เฉพาะพนักงานที่ยังทำงานอยู่
export async function employeeRecipients(
  prisma: PrismaClient,
  type: NotificationType,
  fallback: (role: { roleName: string; permissions: Permission[] }) => boolean,
): Promise<string[]> {
  const chosen = await prisma.notificationSettingRole.findMany({
    where: {
      isActive: true,
      roleId: { not: null },
      setting: { notiType: notiTypeOf(type), isActive: true },
    },
    select: { roleId: true },
  });
  const chosenRoles = new Set(chosen.map((row) => row.roleId));
  // สิทธิ์มาได้ทั้งรหัส Action และสิทธิ์ทั้งเมนู (ข้อมูลของ SA) จึงคิดด้วย permissionsOf ไม่ใช่กรองใน SQL
  const accounts = await prisma.accounts_Roles.findMany({
    where: { role: { isActive: true } },
    select: {
      empCode: true,
      roleId: true,
      role: {
        select: { roleName: true, permissions: { select: MATRIX_SELECT } },
      },
    },
  });
  const codes = [
    ...new Set(
      accounts
        .filter((account) =>
          chosenRoles.size > 0
            ? chosenRoles.has(account.roleId)
            : fallback({
                roleName: account.role.roleName,
                permissions: permissionsOf(account.role.permissions),
              }),
        )
        .map((account) => account.empCode),
    ),
  ];
  const employees = await prisma.employeeView.findMany({
    where: { empCode: { in: codes } },
    select: { empCode: true, empStatus: true },
  });
  return employees
    .filter((employee) => isEmployeeActive(employee.empStatus))
    .map((employee) => employee.empCode);
}
