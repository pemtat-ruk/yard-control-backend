import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { Permission } from '../auth/domain/permissions.js';
import {
  MATRIX_SELECT,
  permissionsOf,
} from '../auth/domain/role-permissions.js';
import { CUSTOMER_ROLE } from '../auth/domain/roles.js';
import { KEY_PERMISSION } from './domain/role-change.js';
import {
  grantedKeys,
  matrixItems,
  missingView,
  type MatrixItem,
} from './domain/role-matrix.js';

export type RoleMatrix = {
  menus: {
    id: number;
    nameTh: string;
    nameEn: string;
    groups: {
      // null = เมนูที่ไม่มีเมนูย่อย
      id: number | null;
      nameTh: string | null;
      nameEn: string | null;
      // permissions: สิทธิ์ในระบบที่ข้อนี้ให้ — หน้าเว็บใช้บอกข้อที่ให้มากกว่าชื่อ หรือปิดอยู่
      items: { key: string; name: string | null; permissions: Permission[] }[];
    }[];
  }[];
  roles: {
    id: number;
    name: string;
    description: string | null;
    keys: string[];
  }[];
};

type Db = PrismaService | Prisma.TransactionClient;

// ชื่อจากฐานข้อมูลของ SA บางแถวมีขึ้นบรรทัดใหม่ต่อท้าย
const clean = (text: string | null): string => text?.trim() ?? '';

// Screen "กำหนดสิทธิ์สำหรับกลุ่มผู้ใช้งาน" และ "Matrix สิทธิ์ตามกลุ่มผู้ใช้งาน"
@Injectable()
export class RoleMatrixService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async catalog(db: Db) {
    const menus = await db.menu_Groups.findMany({
      where: { isActive: true },
      orderBy: [{ sequenceNo: 'asc' }, { menuId: 'asc' }],
    });
    const subMenus = await db.menu_Sub_Groups.findMany();
    const actions = await db.permission_Actions.findMany({
      orderBy: { actionId: 'asc' },
    });
    const items = matrixItems(
      menus.map((menu) => menu.menuId),
      actions,
    );
    return { menus, subMenus, items };
  }

  async get(): Promise<RoleMatrix> {
    const [{ menus, subMenus, items }, roles] = await Promise.all([
      this.catalog(this.prisma),
      this.prisma.roles.findMany({
        where: { isActive: true, NOT: { roleName: CUSTOMER_ROLE } },
        include: { permissions: { select: MATRIX_SELECT } },
        orderBy: { roleId: 'asc' },
      }),
    ]);
    const groupsOf = (own: MatrixItem[]) =>
      [...new Set(own.map((item) => item.menuSubId))].map((menuSubId) => {
        const sub = subMenus.find((row) => row.menuSubId === menuSubId);
        return {
          id: menuSubId === null ? null : Number(menuSubId),
          nameTh: sub ? clean(sub.menuSubNameTh) : null,
          nameEn: sub ? clean(sub.menuSubNameEn) : null,
          items: own
            .filter((item) => item.menuSubId === menuSubId)
            .map(({ key, name, permissions }) => ({ key, name, permissions })),
        };
      });
    return {
      menus: menus.flatMap((menu) => {
        const own = items.filter((item) => item.menuId === menu.menuId);
        if (own.length === 0) return [];
        return [
          {
            id: Number(menu.menuId),
            nameTh: clean(menu.menuNameTh),
            nameEn: clean(menu.menuNameEn),
            groups: groupsOf(own),
          },
        ];
      }),
      roles: roles.map((role) => ({
        id: Number(role.roleId),
        name: role.roleName,
        description: role.roleDescription,
        keys: grantedKeys(items, role.permissions),
      })),
    };
  }

  // แทนที่สิทธิ์ของกลุ่มด้วยข้อที่เลือก — มีผลกับพนักงานในกลุ่มทันที (สิทธิ์อ่านใหม่ทุกคำขอ)
  async update(
    actor: AuthUser,
    roleId: number,
    keys: string[],
  ): Promise<RoleMatrix> {
    const changes = await this.prisma.$transaction(async (tx) => {
      // ล็อกกลุ่มนี้: สองคนบันทึกพร้อมกันเข้าทีละคำขอ
      await tx.$queryRaw`SELECT RoleID FROM Roles WITH (UPDLOCK, ROWLOCK) WHERE RoleID = ${roleId}`;
      const role = await tx.roles.findFirst({
        where: {
          roleId,
          isActive: true,
          NOT: { roleName: CUSTOMER_ROLE },
        },
        include: { permissions: { select: { id: true, ...MATRIX_SELECT } } },
      });
      if (!role) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'RECORD_NOT_FOUND',
          'Role not found',
        );
      }
      const { items } = await this.catalog(tx);
      const selected = items.filter((item) => keys.includes(item.key));
      if (selected.length !== keys.length) {
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'ROLE_PERMISSION_INVALID',
          'A permission does not exist',
        );
      }
      if (missingView(items, keys).length > 0) {
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'ROLE_PERMISSION_NEEDS_VIEW',
          'Print, export or edit needs the view permission of the same menu',
        );
      }
      const before = grantedKeys(items, role.permissions);
      const added = keys.filter((key) => !before.includes(key));
      const removed = before.filter((key) => !keys.includes(key));
      if (added.length === 0 && removed.length === 0) return null;

      // ลบเฉพาะแถวที่ให้สิทธิ์ในระบบ แถวอื่นของ SA (เช่น เมนูคู่มือ) คงไว้
      await tx.role_Permission_Matrix.deleteMany({
        where: {
          id: {
            in: role.permissions
              .filter((row) => permissionsOf([row]).length > 0)
              .map((row) => row.id),
          },
        },
      });
      await tx.role_Permission_Matrix.createMany({
        data: selected.map((item) => ({
          roleId: role.roleId,
          menuId: item.menuId,
          menuSubId: item.menuSubId,
          actionId: item.actionId,
          createdBy: actor.id,
        })),
      });
      await this.assertActorKeepsKey(tx, actor);
      return { role: role.roleName, added, removed };
    });
    if (changes) {
      await this.audit.record({
        actor: actor.id,
        action: 'ROLE_PERMISSION_UPDATE',
        entity: 'role',
        entityId: roleId,
        detail: changes,
      });
    }
    return this.get();
  }

  // ตรวจหลังบันทึกใน transaction: ผู้แก้ต้องยังแก้สิทธิ์ได้จากกลุ่มที่เหลือ ไม่เช่นนั้นยกเลิกทั้งหมด
  private async assertActorKeepsKey(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
  ): Promise<void> {
    const accounts = await tx.accounts_Roles.findMany({
      where: { empCode: actor.id, role: { isActive: true } },
      select: { role: { select: { permissions: { select: MATRIX_SELECT } } } },
    });
    const left = permissionsOf(
      accounts.flatMap((account) => account.role.permissions),
    );
    if (!left.includes(KEY_PERMISSION)) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'PERMISSION_SELF_LOCKOUT',
        'You cannot remove your own permission to edit group permissions',
      );
    }
  }
}
