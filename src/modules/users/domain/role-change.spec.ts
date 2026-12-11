import type { Permission } from '../../auth/domain/permissions.js';
import { planRoleChange } from './role-change.js';

const STAFF = 2n;
const INSPECTOR = 4n;
const IT = 7n;
const allRoles: { roleId: bigint; permissions: Permission[] }[] = [
  { roleId: STAFF, permissions: ['BOOKING_VIEW'] },
  { roleId: INSPECTOR, permissions: ['SLOT_INSPECT'] },
  { roleId: IT, permissions: ['USER_EDIT', 'ROLE_EDIT'] },
];
const it001 = {
  id: 'IT001',
  permissions: [
    'USER_ADD',
    'USER_EDIT',
    'USER_DELETE',
    'ROLE_EDIT',
    'BOOKING_VIEW',
    'SLOT_INSPECT',
  ] satisfies Permission[],
};
const change = (
  current: bigint[],
  wanted: bigint[],
  actor: { id: string; permissions: Permission[] } = it001,
  targetCode = 'YD001',
) =>
  planRoleChange({
    targetCode,
    targetActive: true,
    actor,
    allRoles,
    current,
    wanted,
  });

describe('planRoleChange for an inactive employee', () => {
  const inactive = (current: bigint[], wanted: bigint[]) =>
    planRoleChange({
      targetCode: 'EMP-X',
      targetActive: false,
      actor: {
        id: 'EMP-ADMIN',
        permissions: [
          'USER_ADD',
          'USER_EDIT',
          'USER_DELETE',
          ...allRoles.flatMap((role) => role.permissions),
        ],
      },
      allRoles,
      current,
      wanted,
    });

  it('refuses a first role, another role and a swap', () => {
    const refused = { ok: false, error: 'EMPLOYEE_INACTIVE' };
    expect(inactive([], [STAFF])).toEqual(refused);
    expect(inactive([STAFF], [STAFF, INSPECTOR])).toEqual(refused);
    expect(inactive([STAFF], [INSPECTOR])).toEqual(refused);
  });

  it('still allows roles to be removed', () => {
    expect(inactive([STAFF, INSPECTOR], [STAFF])).toEqual({
      ok: true,
      grant: [],
      revoke: [INSPECTOR],
    });
    expect(inactive([STAFF], [])).toEqual({
      ok: true,
      grant: [],
      revoke: [STAFF],
    });
  });
});

describe('planRoleChange', () => {
  it('lists the roles to add and remove', () => {
    expect(change([STAFF], [INSPECTOR])).toEqual({
      ok: true,
      grant: [INSPECTOR],
      revoke: [STAFF],
    });
  });

  it('refuses a role that does not exist', () => {
    expect(change([], [99n])).toEqual({ ok: false, error: 'ROLE_NOT_FOUND' });
  });

  it('needs separate permissions to add, edit and delete users', () => {
    const denied = { ok: false, error: 'PERMISSION_DENIED' };
    const editor = {
      id: 'IT002',
      permissions: [
        'USER_EDIT',
        'BOOKING_VIEW',
        'SLOT_INSPECT',
      ] as Permission[],
    };
    expect(change([], [STAFF], editor)).toEqual(denied);
    expect(change([STAFF], [], editor)).toEqual(denied);
    expect(change([STAFF], [INSPECTOR], editor).ok).toBe(true);
  });

  it('stops a user manager from handing out more than they have', () => {
    const manager = {
      id: 'IT002',
      permissions: ['USER_ADD', 'USER_EDIT', 'BOOKING_VIEW'] as Permission[],
    };
    const refused = { ok: false, error: 'PERMISSION_NOT_ALLOWED' };
    expect(change([STAFF], [STAFF, IT], manager, 'IT002')).toEqual(refused);
    // ถอนกลุ่มที่สูงกว่าตัวเองก็ไม่ได้
    expect(change([STAFF, IT], [STAFF], manager)).toEqual(refused);
  });

  it('stops IT from removing their own key permission', () => {
    expect(change([IT], [STAFF], it001, 'IT001')).toEqual({
      ok: false,
      error: 'PERMISSION_SELF_LOCKOUT',
    });
  });

  it('accepts saving without changes', () => {
    expect(change([STAFF], [STAFF], { id: 'X', permissions: [] })).toEqual({
      ok: true,
      grant: [],
      revoke: [],
    });
  });
});
