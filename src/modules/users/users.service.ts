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
import {
  ACTIVE_EMP_STATUSES,
  isEmployeeActive,
} from '../auth/domain/employee-status.js';
import { CUSTOMER_ROLE } from '../auth/domain/roles.js';
import { codesOf, countByRole } from './domain/role-accounts.js';
import { planRoleChange, type RoleChangeError } from './domain/role-change.js';
import {
  NO_ROLE,
  type EmployeeScope,
  type EmployeeSearchQueryDto,
  type EmployeeStatus,
  type ListEmployeesQueryDto,
} from './dto/list-employees-query.dto.js';
import type { UpdateRolesDto } from './dto/update-roles.dto.js';

export type RoleView = {
  id: number;
  name: string;
  description: string | null;
  permissions: Permission[];
};

export type EmployeeView = {
  id: string; // EmpCode
  employeeCode: string;
  name: string;
  department: string | null; // ชื่อฝ่ายจากข้อมูลพนักงานของบริษัท
  position: string | null;
  isActive: boolean; // เปิดใช้งาน (EmpStatus) — false = เข้าสู่ระบบและรับกลุ่มสิทธิ์เพิ่มไม่ได้
  roleIds: number[];
  permissions: Permission[];
};

const ROLE_WITH_PERMISSIONS = {
  permissions: { select: MATRIX_SELECT },
} as const;
const PAGE_SIZE = 50;

export type EmployeePage = {
  items: EmployeeView[];
  total: number;
  page: number;
  pageSize: number;
};

// roles: RoleID → จำนวนพนักงาน (คนที่มีหลายกลุ่มนับในทุกกลุ่ม)
export type EmployeeCounts = {
  total: number;
  noRole: number;
  roles: Record<string, number>;
  // ฝ่ายของคนที่ตรงคำค้นใน scope (ไม่ขึ้นกับฝ่ายที่เลือกอยู่) จึงเปลี่ยนไปฝ่ายอื่นได้เลย
  departments: { name: string; count: number }[];
  // ในแท็บและฝ่ายที่เลือก (ไม่ขึ้นกับสถานะที่กรองอยู่)
  statuses: Record<EmployeeStatus, number>;
  // จำนวนบนแท็บ นับเฉพาะคำค้น
  scopes: Record<EmployeeScope, number>;
};

export type EmployeeExport = { items: EmployeeView[]; truncated: boolean };

// เลือกเฉพาะที่แสดง ไม่อ่านรหัสผ่านของพนักงานจาก view ของบริษัท
const EMPLOYEE_SELECT = {
  empCode: true,
  empName: true,
  deptName: true,
  empPosition: true,
  empStatus: true,
} as const satisfies Prisma.EmployeeViewSelect;

type EmployeeRow = Prisma.EmployeeViewGetPayload<{
  select: typeof EMPLOYEE_SELECT;
}>;
type RoleAccount = Prisma.Accounts_RolesGetPayload<{
  include: { role: { include: typeof ROLE_WITH_PERMISSIONS } };
}>;

const IS_ACTIVE: Prisma.EmployeeViewWhereInput = {
  empStatus: { in: ACTIVE_EMP_STATUSES },
};
// SQL NOT IN ไม่นับค่าว่าง จึงต้องรวมเอง
const IS_INACTIVE: Prisma.EmployeeViewWhereInput = {
  OR: [{ empStatus: null }, { empStatus: { notIn: ACTIVE_EMP_STATUSES } }],
};

type EmployeeFilter = EmployeeSearchQueryDto & { role?: string };

function employeeWhere(
  { q, scope = 'WITH_ROLE', department, status, role }: EmployeeFilter,
  accounts: RoleAccount[],
): Prisma.EmployeeViewWhereInput {
  const search = q?.trim();
  const withRole = codesOf(accounts);
  return {
    AND: [
      scope === 'WITH_ROLE' ? { empCode: { in: withRole } } : {},
      search
        ? {
            OR: [
              { empName: { contains: search } },
              { empCode: { contains: search } },
            ],
          }
        : {},
      department ? { deptName: department } : {},
      status === 'ACTIVE' ? IS_ACTIVE : {},
      status === 'INACTIVE' ? IS_INACTIVE : {},
      role === NO_ROLE ? { empCode: { notIn: withRole } } : {},
      role && role !== NO_ROLE
        ? {
            empCode: {
              in: codesOf(
                accounts.filter((account) => account.roleId === BigInt(role)),
              ),
            },
          }
        : {},
    ],
  };
}

function toView(employee: EmployeeRow, accounts: RoleAccount[]): EmployeeView {
  const mine = accounts.filter(
    (account) => account.empCode === employee.empCode,
  );
  return {
    id: employee.empCode,
    employeeCode: employee.empCode,
    name: employee.empName.trim(),
    department: employee.deptName?.trim() || null,
    position: employee.empPosition,
    isActive: isEmployeeActive(employee.empStatus),
    roleIds: mine.map((account) => Number(account.roleId)),
    permissions: permissionsOf(
      mine.flatMap((account) => account.role.permissions),
    ),
  };
}

// กลุ่มที่ให้พนักงานได้ (ไม่รวมกลุ่มของผู้ขอใช้บริการ)
const STAFF_ROLES = { isActive: true, NOT: { roleName: CUSTOMER_ROLE } };

const ROLE_CHANGE_MESSAGE: Record<RoleChangeError, string> = {
  ROLE_NOT_FOUND: 'A role does not exist',
  PERMISSION_DENIED: 'You do not have permission for this action',
  PERMISSION_NOT_ALLOWED: 'A role has permissions that you do not have',
  EMPLOYEE_INACTIVE: 'An inactive employee cannot be given a role',
  PERMISSION_SELF_LOCKOUT:
    'You cannot remove your own permission to edit group permissions',
};

// ข้อ 2: พนักงานมาจาก vwEmployee_List ของบริษัท — ระบบนี้กำหนดได้แค่กลุ่มสิทธิ์ (Accounts_Roles)
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listRoles(): Promise<RoleView[]> {
    const roles = await this.prisma.roles.findMany({
      where: STAFF_ROLES,
      include: ROLE_WITH_PERMISSIONS,
      orderBy: { roleId: 'asc' },
    });
    return roles.map((role) => ({
      id: Number(role.roleId),
      name: role.roleName,
      description: role.roleDescription,
      permissions: permissionsOf(role.permissions),
    }));
  }

  // scope: มีกลุ่มสิทธิ์แล้ว หรือพนักงานทั้งบริษัทเพื่อกำหนดกลุ่มให้คนใหม่
  // ค้นหา กรอง และแบ่งหน้าที่นี่ทั้งหมด ผลจึงครบทุกคน (เดิมตัดที่ 50 คนแรกโดยไม่บอก)
  async listEmployees(query: ListEmployeesQueryDto): Promise<EmployeePage> {
    const accounts = await this.activeAccounts();
    const where = employeeWhere(query, accounts);
    const total = await this.prisma.employeeView.count({ where });
    // ถอนสิทธิ์คนสุดท้ายของหน้าท้ายแล้วหน้านั้นหายไป: แสดงหน้าท้ายสุดที่ยังมี
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(query.page ?? 1, lastPage);
    const employees = await this.prisma.employeeView.findMany({
      where,
      select: EMPLOYEE_SELECT,
      orderBy: { empCode: 'asc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    return {
      items: employees.map((employee) => toView(employee, accounts)),
      total,
      page,
      pageSize: PAGE_SIZE,
    };
  }

  // จำนวนบนแท็บและตัวกรอง นับจากทุกคนที่ตรงเงื่อนไข ไม่ใช่แค่หน้าที่เปิดอยู่
  async countEmployees({
    q,
    scope,
    department,
    status,
  }: EmployeeSearchQueryDto): Promise<EmployeeCounts> {
    const accounts = await this.activeAccounts();
    const where = employeeWhere({ q, scope, department, status }, accounts);
    const countStatus = (value: EmployeeStatus) =>
      this.prisma.employeeView.count({
        where: employeeWhere({ q, scope, department, status: value }, accounts),
      });
    const [
      total,
      withRole,
      departments,
      active,
      inactive,
      withRoleTab,
      allTab,
    ] = await Promise.all([
      this.prisma.employeeView.count({ where }),
      this.prisma.employeeView.findMany({
        where: { AND: [where, { empCode: { in: codesOf(accounts) } }] },
        select: { empCode: true },
      }),
      this.prisma.employeeView.groupBy({
        by: ['deptName'],
        where: employeeWhere({ q, scope }, accounts),
        _count: { _all: true },
        orderBy: { deptName: 'asc' },
      }),
      countStatus('ACTIVE'),
      countStatus('INACTIVE'),
      this.prisma.employeeView.count({
        where: employeeWhere({ q, scope: 'WITH_ROLE' }, accounts),
      }),
      this.prisma.employeeView.count({
        where: employeeWhere({ q, scope: 'ALL' }, accounts),
      }),
    ]);
    return {
      total,
      noRole: total - withRole.length,
      roles: countByRole(
        withRole.map((employee) => employee.empCode),
        accounts,
      ),
      departments: departments.flatMap((row) => {
        const name = row.deptName?.trim();
        return name ? [{ name, count: row._count._all }] : [];
      }),
      statuses: { ACTIVE: active, INACTIVE: inactive },
      scopes: { WITH_ROLE: withRoleTab, ALL: allTab },
    };
  }

  // ส่งออกเฉพาะพนักงานที่มีกลุ่มสิทธิ์ ไม่ใช่รายชื่อทั้งบริษัท และบันทึกว่าใครส่งออกเมื่อไร
  async exportEmployees(actor: AuthUser): Promise<EmployeeExport> {
    const accounts = await this.activeAccounts();
    const employees = await this.prisma.employeeView.findMany({
      where: employeeWhere({ scope: 'WITH_ROLE' }, accounts),
      select: EMPLOYEE_SELECT,
      orderBy: { empCode: 'asc' },
    });
    await this.audit.record({
      actor: actor.id,
      action: 'EMPLOYEE_EXPORT',
      entity: 'employee',
      detail: { count: employees.length },
    });
    return {
      items: employees.map((employee) => toView(employee, accounts)),
      truncated: false,
    };
  }

  // กลุ่มที่ปิดใช้ไม่ให้สิทธิ์แล้ว (เหมือนตอนเข้าสู่ระบบ)
  private activeAccounts(): Promise<RoleAccount[]> {
    return this.prisma.accounts_Roles.findMany({
      where: { role: { isActive: true } },
      include: { role: { include: ROLE_WITH_PERMISSIONS } },
    });
  }

  async updateRoles(
    actor: AuthUser,
    empCode: string,
    dto: UpdateRolesDto,
  ): Promise<EmployeeView> {
    const employee = await this.prisma.employeeView.findUnique({
      where: { empCode },
      select: EMPLOYEE_SELECT,
    });
    if (!employee) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'RECORD_NOT_FOUND',
        'Employee not found',
      );
    }
    const [allRoles, current] = await Promise.all([
      this.prisma.roles.findMany({
        where: STAFF_ROLES,
        include: ROLE_WITH_PERMISSIONS,
      }),
      this.prisma.accounts_Roles.findMany({
        where: { empCode, role: { isActive: true } },
      }),
    ]);
    const plan = planRoleChange({
      targetCode: empCode,
      targetActive: isEmployeeActive(employee.empStatus),
      actor,
      allRoles: allRoles.map((role) => ({
        roleId: role.roleId,
        permissions: permissionsOf(role.permissions),
      })),
      current: current.map((account) => account.roleId),
      wanted: dto.roleIds.map((id) => BigInt(id)),
    });
    if (!plan.ok) {
      throw new ApiException(
        plan.error === 'PERMISSION_DENIED'
          ? HttpStatus.FORBIDDEN
          : HttpStatus.UNPROCESSABLE_ENTITY,
        plan.error,
        ROLE_CHANGE_MESSAGE[plan.error],
      );
    }

    await this.prisma.$transaction([
      this.prisma.accounts_Roles.deleteMany({
        where: { empCode, roleId: { in: plan.revoke } },
      }),
      this.prisma.accounts_Roles.createMany({
        data: plan.grant.map((roleId) => ({
          empCode,
          roleId,
          createdBy: actor.id,
        })),
      }),
    ]);
    if (plan.grant.length > 0 || plan.revoke.length > 0) {
      await this.audit.record({
        actor: actor.id,
        action: 'ROLE_UPDATE',
        entity: 'employee',
        entityId: empCode,
        detail: {
          grant: plan.grant.map(Number),
          revoke: plan.revoke.map(Number),
        },
      });
    }
    return toView(employee, await this.activeAccounts());
  }
}
