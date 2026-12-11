import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { loadPeople } from '../../common/people.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditQueryDto } from './audit-query.dto.js';

const PAGE_SIZE = 50;

export type AuditView = {
  id: number;
  createdAt: string;
  action: string;
  entity: string;
  entityId: string | null;
  actor: { name: string; employeeCode: string | null } | null;
  detail: Prisma.JsonValue;
};

// หน้าเว็บแสดงเลขหน้า 1 2 3 จึงต้องรู้จำนวนทั้งหมด
export type AuditPage = {
  items: AuditView[];
  total: number;
  page: number;
  pageSize: number;
};

export type AuditEntry = {
  // รหัสผู้ทำรายการ: EmpCode หรือ CusId (null = ระบบทำเอง)
  actor: string | null;
  action: string;
  entity: string;
  entityId?: string | number;
  detail?: Prisma.InputJsonObject;
};

// SQL Server ไม่มีชนิด JSON จึงเก็บ detail เป็นข้อความ JSON
export function parseAuditDetail(text: string | null): Prisma.JsonValue {
  return text === null ? null : (JSON.parse(text) as Prisma.JsonValue);
}

// TransID ของ SA ยาวได้ 20 ตัว (เลขที่การจอง 14 ตัว, รหัสอื่นสั้นกว่า)
const TRANS_ID_MAX = 20;
const ACTION_SUCCESS = 'SUCCESS';

// บันทึกการกระทำที่ต้องตรวจย้อนหลังได้ (login, จองแทน, เปลี่ยนผัง, เปลี่ยนราคา, ค่าปรับ, ให้สิทธิ์)
// ลงตาราง AuditLog ตาม DDL ของ SA (25 พ.ย. 2569): การกระทำ = ActionType, หมวด = ModuleName,
// เลขอ้างอิง = TransID, รายละเอียด (JSON) = NewValue — API ที่หน้าเว็บอ่านยังเป็นรูปเดิม
// ห้ามใส่รหัสผ่าน เบอร์โทร หรือหมายเลขบัตรแรงงานใน detail
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  // client: บันทึกใน transaction เดียวกับงานนั้น (งานไม่สำเร็จ = ไม่มีประวัติ)
  async record(
    entry: AuditEntry,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await client.auditLog.create({
      data: {
        userId: entry.actor,
        userType: await this.userTypeOf(entry.actor, client),
        actionType: entry.action,
        moduleName: entry.entity,
        transId: entry.entityId?.toString().slice(0, TRANS_ID_MAX),
        newValue: entry.detail && JSON.stringify(entry.detail),
        actionStatus: ACTION_SUCCESS,
      },
    });
  }

  // ผู้ทำรายการเป็นลูกค้า (CusId) หรือพนักงาน (EmpCode) — ว่าง = ระบบทำเอง
  private async userTypeOf(
    actor: string | null,
    client: Prisma.TransactionClient,
  ): Promise<string> {
    if (actor === null) return 'SYSTEM';
    const customer = await client.cRMCustomer.findFirst({
      where: { cusId: actor },
      select: { id: true },
    });
    return customer ? 'CUSTOMER' : 'EMPLOYEE';
  }

  // ใหม่สุดก่อน หน้าละ PAGE_SIZE รายการ (หน้า 1 = ใหม่สุด) พร้อมจำนวนทั้งหมดสำหรับเลขหน้า
  async list(query: AuditQueryDto): Promise<AuditPage> {
    const page = query.page ?? 1;
    const actorCodes = await this.actorCodesMatching(query.q?.trim());
    if (actorCodes?.length === 0) {
      return { items: [], total: 0, page, pageSize: PAGE_SIZE };
    }
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { actionType: query.action } : {}),
      ...(query.from || query.to
        ? {
            createdDate: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(actorCodes ? { userId: { in: actorCodes } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const people = await loadPeople(
      this.prisma,
      rows.map((row) => row.userId),
    );
    const items = rows.map((row) => ({
      id: Number(row.id),
      createdAt: (row.createdDate ?? new Date(0)).toISOString(),
      action: row.actionType ?? '',
      entity: row.moduleName ?? '',
      entityId: row.transId,
      actor: row.userId
        ? (people.get(row.userId) ?? {
            name: row.userId,
            employeeCode: null,
          })
        : null,
      detail: parseAuditDetail(row.newValue),
    }));
    return { items, total, page, pageSize: PAGE_SIZE };
  }

  // ค้นจากชื่อหรือรหัสพนักงาน — undefined = ไม่ได้ค้น
  private async actorCodesMatching(
    q: string | undefined,
  ): Promise<string[] | undefined> {
    if (!q) return undefined;
    const employees = await this.prisma.employeeView.findMany({
      where: {
        OR: [{ empName: { contains: q } }, { empCode: { contains: q } }],
      },
      select: { empCode: true },
    });
    return employees.map((employee) => employee.empCode);
  }
}
