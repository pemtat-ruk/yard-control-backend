import {
  grantedKeys,
  matrixItems,
  type ActionRow,
  missingView,
} from './role-matrix.js';

const action = (
  id: number,
  code: string,
  menuId: number,
  menuSubId: number | null = null,
): ActionRow => ({
  actionId: BigInt(id),
  actionCode: code,
  actionName: code,
  menuId: BigInt(menuId),
  menuSubId: menuSubId === null ? null : BigInt(menuSubId),
});

// เหมือน YCSDB: Action ของเมนูตั้งค่าไม่มี MenuSubID และรหัส 27 กับ 31 ซ้ำกัน
const items = matrixItems(
  [1n, 6n, 8n, 10n, 11n],
  [
    action(7, 'can_view_check', 6),
    action(8, 'can_edit_check', 6),
    action(19, 'can_rp_fine', 8, 5),
    action(27, 'can_st_view_crm', 11),
    action(31, 'can_st_view_crm', 11),
  ],
);

describe('matrixItems', () => {
  it('lists one item per action, or the whole menu when it has none', () => {
    expect(items.map((item) => item.key)).toEqual([
      'menu-1',
      'action-7',
      'action-8',
      'action-19',
      'action-27',
      'action-31',
    ]);
  });

  it('tells the duplicated codes apart', () => {
    const permissions = (key: string) =>
      items.find((item) => item.key === key)?.permissions;
    expect(permissions('action-27')).toEqual(['CUSTOMER_VIEW']);
    expect(permissions('action-31')).toEqual(['ROLE_VIEW']);
  });
});

describe('grantedKeys', () => {
  const row = (
    menuId: number,
    menuSubId: number | null = null,
    code: string | null = null,
    actionMenuId = menuId,
  ) => ({
    menuId: BigInt(menuId),
    menuSubId: menuSubId === null ? null : BigInt(menuSubId),
    action:
      code === null ? null : { actionCode: code, menuId: BigInt(actionMenuId) },
  });

  it('ticks every action for a whole-menu row', () => {
    expect(grantedKeys(items, [row(6)])).toEqual(['action-7', 'action-8']);
  });

  it('shows what a mismatched row really grants', () => {
    expect(grantedKeys(items, [row(8, 5, 'can_create_fine', 7)])).toEqual([
      'action-19',
    ]);
  });

  it('ticks nothing without rows', () => {
    expect(grantedKeys(items, [])).toEqual([]);
  });
});

describe('missingView', () => {
  const item = (key: string, menuSubId: bigint | null) => ({
    key,
    menuId: 8n,
    menuSubId,
    actionId: 1n,
    name: key,
    permissions: [],
  });
  // กลุ่มย่อย 6: ดู พิมพ์ ส่งออก; กลุ่มย่อย 7: ดู ส่งออก
  const items = [
    item('view-6', 6n),
    item('print-6', 6n),
    item('export-6', 6n),
    item('view-7', 7n),
    item('export-7', 7n),
  ];

  it('accepts view alone, nothing, or view with the others', () => {
    expect(missingView(items, [])).toEqual([]);
    expect(missingView(items, ['view-6'])).toEqual([]);
    expect(missingView(items, ['view-6', 'print-6', 'export-6'])).toEqual([]);
  });

  it('finds print or export without the view of the same group', () => {
    expect(missingView(items, ['export-6'])).toEqual(['export-6']);
    expect(missingView(items, ['view-6', 'export-7'])).toEqual(['export-7']);
  });
});
