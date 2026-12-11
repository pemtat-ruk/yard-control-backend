import { permissionsOf, type MatrixRow } from './role-permissions.js';
import { matrixRowsOf } from './sa-permissions.js';
import { ROLE_NAMES, type RoleName } from './roles.js';

const row = (
  menuId: number,
  menuSubId: number | null = null,
  code: string | null = null,
  actionMenuId = menuId,
): MatrixRow => ({
  menuId: BigInt(menuId),
  menuSubId: menuSubId === null ? null : BigInt(menuSubId),
  action:
    code === null ? null : { actionCode: code, menuId: BigInt(actionMenuId) },
});

describe('permissionsOf', () => {
  it('grants a whole menu when the SA row has no action', () => {
    expect(permissionsOf([row(1)])).toEqual(['BOOKING_SCHEDULE_VIEW']);
    expect(permissionsOf([row(2)])).toEqual(['BOOKING_CREATE_ON_BEHALF']);
    expect(permissionsOf([row(3)])).toEqual(['BOOKING_IMPORT_LONG_TERM']);
    expect(permissionsOf([row(6)])).toEqual([
      'SLOT_INSPECT',
      'SLOT_STATUS_EDIT',
    ]);
    expect(permissionsOf([row(9)])).toEqual(['DASHBOARD_VIEW']);
  });

  it('keeps each report separate', () => {
    expect(permissionsOf([row(8, 5, 'can_rp_fine')])).toEqual([
      'REPORT_FINE_VIEW',
    ]);
  });

  it('does not open fines, reports or settings from a menu row alone', () => {
    expect(permissionsOf([row(7), row(8), row(10), row(11)])).toEqual([]);
  });

  it('gives only view access for a sub-menu row without an action', () => {
    expect(permissionsOf([row(11, 9)])).toEqual(['ROLE_VIEW']);
  });

  it('keeps system settings with whoever can edit group permissions', () => {
    expect(permissionsOf([row(11, 6, 'can_st_edit_em')])).toEqual([
      'USER_EDIT',
    ]);
    expect(
      permissionsOf([row(11, 8, 'can_st_edit_role_permission')]),
    ).toContain('PRICING_MANAGE');
  });

  it('tells the duplicated view code apart by its sub-menu', () => {
    expect(permissionsOf([row(11, 7, 'can_st_view_crm')])).toEqual([
      'CUSTOMER_VIEW',
    ]);
    expect(permissionsOf([row(11, 8, 'can_st_view_crm')])).toEqual([
      'ROLE_VIEW',
    ]);
  });

  it('gives only view access when the action belongs to another menu', () => {
    expect(permissionsOf([row(8, 5, 'can_create_fine', 7)])).toEqual([
      'REPORT_FINE_VIEW',
    ]);
  });

  it('gives nothing for unknown codes', () => {
    expect(
      permissionsOf([row(4, null, 'SETTINGS_MANAGE'), row(4, null, 'can_x')]),
    ).toEqual([]);
  });

  it('merges rows without duplicates', () => {
    expect(
      permissionsOf([
        row(4, null, 'can_print_booking_fine'),
        row(5, null, 'can_print_payment'),
      ]),
    ).toEqual(['BOOKING_PRINT']);
  });
});

describe('SA master data', () => {
  const of = (name: RoleName) => permissionsOf(matrixRowsOf(name));

  it('has the 125 rows of Role_Permission_Matrix', () => {
    expect(ROLE_NAMES.flatMap((name) => matrixRowsOf(name))).toHaveLength(125);
  });

  it.each<RoleName>(['Operation Inspector', 'Operation Manager'])(
    'keeps bookings, payments and the dashboard away from %s',
    (name) => {
      const denied = of(name).filter((permission) =>
        /^(BOOKING|PAYMENT|REPORT_PAYMENT|REPORT_BOOKING|DASHBOARD)/.test(
          permission,
        ),
      );
      expect(denied).toEqual([]);
      expect(of(name)).toContain('FINE_CREATE');
    },
  );

  it('lets only the operation manager and IT approve the blacklist', () => {
    expect(
      ROLE_NAMES.filter((name) => of(name).includes('BLACKLIST_EDIT')),
    ).toEqual(['Operation Manager', 'IT Master']);
  });

  it('lets executives read reports without recording fines', () => {
    expect(of('Executive Viewer')).toContain('REPORT_FINE_VIEW');
    expect(of('Executive Viewer')).not.toContain('FINE_CREATE');
    expect(of('Executive Viewer')).not.toContain('FINE_VIEW');
  });

  it('lets only IT manage the system', () => {
    expect(
      ROLE_NAMES.filter((name) => of(name).includes('SETTINGS_MANAGE')),
    ).toEqual(['IT Master']);
  });
});
