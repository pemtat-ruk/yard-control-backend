import type { Permission } from '../../auth/domain/permissions.js';

export type RoleChangeError =
  | 'ROLE_NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'PERMISSION_NOT_ALLOWED'
  | 'EMPLOYEE_INACTIVE'
  | 'PERMISSION_SELF_LOCKOUT';

export type RoleChange =
  | { ok: true; grant: bigint[]; revoke: bigint[] }
  | { ok: false; error: RoleChangeError };

type Role = { roleId: bigint; permissions: Permission[] };

// ผู้ที่แก้สิทธิ์ของกลุ่มได้ต้องเหลืออย่างน้อยตัวผู้แก้เอง ไม่เช่นนั้นอาจไม่มีใครให้สิทธิ์คืนได้
export const KEY_PERMISSION: Permission = 'ROLE_EDIT';

// เพิ่มผู้ใช้ (ยังไม่มีกลุ่ม) / ลบผู้ใช้ (ถอนทุกกลุ่ม) / เปลี่ยนกลุ่ม เป็นคนละสิทธิ์ตาม Master data ของ SA
function neededPermission(current: bigint[], wanted: bigint[]): Permission {
  if (current.length === 0) return 'USER_ADD';
  return wanted.length === 0 ? 'USER_DELETE' : 'USER_EDIT';
}

// เทียบกลุ่มสิทธิ์เดิมกับที่ต้องการ แล้วตรวจว่าผู้แก้ทำได้
export function planRoleChange(input: {
  targetCode: string;
  targetActive: boolean; // false = ถอนกลุ่มได้อย่างเดียว
  actor: { id: string; permissions: ReadonlyArray<Permission> };
  allRoles: Role[]; // กลุ่มที่ให้พนักงานได้
  current: bigint[];
  wanted: bigint[];
}): RoleChange {
  const { targetCode, targetActive, actor, allRoles, current, wanted } = input;
  const byId = new Map(allRoles.map((role) => [role.roleId, role]));
  if (wanted.some((id) => !byId.has(id))) {
    return { ok: false, error: 'ROLE_NOT_FOUND' };
  }
  const grant = wanted.filter((id) => !current.includes(id));
  const revoke = current.filter((id) => !wanted.includes(id));
  if (grant.length === 0 && revoke.length === 0) {
    return { ok: true, grant, revoke };
  }
  if (!actor.permissions.includes(neededPermission(current, wanted))) {
    return { ok: false, error: 'PERMISSION_DENIED' };
  }
  if (grant.length > 0 && !targetActive) {
    return { ok: false, error: 'EMPLOYEE_INACTIVE' };
  }
  const permissionsOfRoles = (ids: bigint[]) =>
    ids.flatMap((id) => byId.get(id)?.permissions ?? []);
  // ให้หรือถอนกลุ่มที่มีสิทธิ์มากกว่าตัวเองไม่ได้ — กันคนที่จัดการผู้ใช้ได้มอบสิทธิ์ IT ให้ตัวเอง
  const changed = permissionsOfRoles([...grant, ...revoke]);
  if (changed.some((item) => !actor.permissions.includes(item))) {
    return { ok: false, error: 'PERMISSION_NOT_ALLOWED' };
  }
  if (
    targetCode === actor.id &&
    actor.permissions.includes(KEY_PERMISSION) &&
    !permissionsOfRoles(wanted).includes(KEY_PERMISSION)
  ) {
    return { ok: false, error: 'PERMISSION_SELF_LOCKOUT' };
  }
  return { ok: true, grant, revoke };
}
