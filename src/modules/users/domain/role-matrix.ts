import type { Permission } from '../../auth/domain/permissions.js';
import {
  DUPLICATE_VIEW_CODE,
  permissionsOf,
  SUB_MENU,
  type MatrixRow,
} from '../../auth/domain/role-permissions.js';
import { subMenuOf } from '../../auth/domain/sa-permissions.js';

export type ActionRow = {
  actionId: bigint;
  actionCode: string;
  actionName: string | null;
  menuId: bigint | null;
  menuSubId: bigint | null;
};

// สิทธิ์หนึ่งข้อที่ติ๊กได้ในหน้าสิทธิ์ของกลุ่ม = หนึ่งแถวที่จะบันทึกลง Role_Permission_Matrix
export type MatrixItem = {
  key: string;
  menuId: bigint;
  menuSubId: bigint | null;
  actionId: bigint | null;
  name: string | null; // null = สิทธิ์ทั้งเมนู (หน้าจอใช้ชื่อเมนู)
  permissions: Permission[];
};

function subMenuOfAction(action: ActionRow, actions: ActionRow[]) {
  if (action.menuSubId !== null) return action.menuSubId;
  // YCSDB ใช้รหัสนี้ซ้ำ: รายการแรก = รายชื่อผู้ขอใช้บริการ รายการหลัง = สิทธิ์ของกลุ่ม
  const repeated =
    action.actionCode === DUPLICATE_VIEW_CODE &&
    actions.some(
      (other) =>
        other.actionCode === DUPLICATE_VIEW_CODE &&
        other.actionId < action.actionId,
    );
  return repeated ? SUB_MENU.ROLE : subMenuOf(action.actionCode);
}

// รายการสิทธิ์ทั้งหมดจากเมนูและ Action ในฐานข้อมูล (menuIds เรียงตามลำดับที่แสดง)
// เมนูที่ไม่มี Action = ติ๊กทั้งเมนู; สิทธิ์ที่ระบบไม่ได้ใช้ (เช่น คู่มือ ซึ่งทุกคนเปิดได้) ไม่แสดง
export function matrixItems(
  menuIds: bigint[],
  actions: ActionRow[],
): MatrixItem[] {
  return menuIds
    .flatMap((menuId): MatrixItem[] => {
      const own = actions.filter((action) => action.menuId === menuId);
      if (own.length === 0) {
        return [
          {
            key: `menu-${menuId}`,
            menuId,
            menuSubId: null,
            actionId: null,
            name: null,
            permissions: permissionsOf([
              { menuId, menuSubId: null, action: null },
            ]),
          },
        ];
      }
      return own.map((action) => {
        const menuSubId = subMenuOfAction(action, actions);
        return {
          key: `action-${action.actionId}`,
          menuId,
          menuSubId,
          actionId: action.actionId,
          name: action.actionName,
          permissions: permissionsOf([{ menuId, menuSubId, action }]),
        };
      });
    })
    .filter((item) => item.permissions.length > 0);
}

// พิมพ์ ส่งออก หรือแก้ไข ต้องมีข้อแรกของกลุ่มย่อย ("ดู") ด้วย — หน้าเว็บติ๊กให้เอง ตรงนี้กันคำขอที่ส่งมาตรงๆ
// คืนข้อที่ขาด "ดู" (ว่าง = ใช้ได้)
export function missingView(items: MatrixItem[], keys: string[]): string[] {
  const firstOf = new Map<string, string>();
  for (const item of items) {
    const group = `${item.menuId}:${item.menuSubId ?? ''}`;
    if (!firstOf.has(group)) firstOf.set(group, item.key);
  }
  return items
    .filter((item) => keys.includes(item.key))
    .filter((item) => {
      const view = firstOf.get(`${item.menuId}:${item.menuSubId ?? ''}`);
      return view !== item.key && !keys.includes(view ?? '');
    })
    .map((item) => item.key);
}

// ข้อที่กลุ่มมีอยู่: คิดจากสิทธิ์จริงของแต่ละแถวในเมนูเดียวกัน
// (แถวทั้งเมนูจึงติ๊กครบทุกข้อ และแถวที่ Action ไม่ตรงเมนูแสดงเท่าที่ได้จริง)
export function grantedKeys(items: MatrixItem[], rows: MatrixRow[]): string[] {
  const granted = rows.map((row) => ({
    menuId: row.menuId,
    permissions: permissionsOf([row]),
  }));
  return items
    .filter((item) =>
      granted.some(
        (row) =>
          row.menuId === item.menuId &&
          item.permissions.every((code) => row.permissions.includes(code)),
      ),
    )
    .map((item) => item.key);
}
