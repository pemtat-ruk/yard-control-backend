import { HttpStatus, Injectable } from '@nestjs/common';
import type { CRMCustomer, Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { toDbDate, todayInBangkok } from '../../common/service-date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import type { UserType } from '../auth/domain/permissions.js';
import { BOOKING_ACTIVE } from '../booking/domain/booking-status.js';
import type {
  CustomerFilterQueryDto,
  ListCustomersQueryDto,
} from './dto/customers.dto.js';

const PAGE_SIZE = 50;
const EXPORT_LIMIT = 5000;
const LABOR = 'Labor';

export type CustomerAccount = {
  id: string; // CusId
  name: string;
  userType: UserType;
  phone: string | null;
  laborCardNo: string | null;
  coatNo: number | null;
  isActive: boolean;
  createdAt: string | null;
};

export type CustomerPage = {
  items: CustomerAccount[];
  total: number;
  page: number;
  pageSize: number;
};

export type CustomerExport = { items: CustomerAccount[]; truncated: boolean };

function filterWhere(
  query: CustomerFilterQueryDto,
): Prisma.CRMCustomerWhereInput {
  const keyword = query.q?.trim();
  return {
    AND: [
      keyword
        ? {
            OR: [
              { cusId: { contains: keyword } },
              { firstName: { contains: keyword } },
              { lastName: { contains: keyword } },
              { telephone: { contains: keyword } },
              { laborCode: { contains: keyword } },
            ],
          }
        : {},
      query.type === 'GREEN_SHIRT' ? { cusType: LABOR } : {},
      // อื่นๆ (รวมว่าง) = ผู้ซื้อ ตรงกับ userTypeOf
      query.type === 'BUYER'
        ? { OR: [{ cusType: null }, { NOT: { cusType: LABOR } }] }
        : {},
      query.status ? { isActive: query.status === 'ACTIVE' } : {},
    ],
  };
}

function toAccount(customer: CRMCustomer): CustomerAccount {
  return {
    id: customer.cusId,
    name: customerName(customer),
    userType: userTypeOf(customer.cusType),
    phone: customer.telephone,
    laborCardNo: customer.laborCode,
    coatNo: customer.coatNo,
    isActive: customer.isActive,
    createdAt: customer.createdDate?.toISOString() ?? null,
  };
}

// Screen "รายชื่อผู้ขอใช้บริการ" (ตั้งค่าระบบ)
// ชื่อ เบอร์ และบัตรมาจาก CRM (อ่านอย่างเดียว) จึงแก้เองไม่ได้ แก้ไข = ดึงข้อมูลล่าสุดจาก CRM หรือเปิดบัญชีคืน
// ลบ = ปิดบัญชี ไม่ลบแถว เพราะการจองและค่าปรับเดิมยังอ้างถึง
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListCustomersQueryDto): Promise<CustomerPage> {
    const page = query.page ?? 1;
    const where = filterWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.cRMCustomer.findMany({
        where,
        orderBy: { cusId: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      this.prisma.cRMCustomer.count({ where }),
    ]);
    return { items: rows.map(toAccount), total, page, pageSize: PAGE_SIZE };
  }

  // ไฟล์มีเบอร์โทรและเลขบัตร จึงบันทึกว่าใครส่งออกเมื่อไร (PDPA)
  async export(
    actor: AuthUser,
    query: CustomerFilterQueryDto,
  ): Promise<CustomerExport> {
    const rows = await this.prisma.cRMCustomer.findMany({
      where: filterWhere(query),
      orderBy: { cusId: 'asc' },
      take: EXPORT_LIMIT + 1,
    });
    const items = rows.slice(0, EXPORT_LIMIT).map(toAccount);
    await this.audit.record({
      actor: actor.id,
      action: 'CUSTOMER_EXPORT',
      entity: 'customer',
      detail: { count: items.length },
    });
    return { items, truncated: rows.length > EXPORT_LIMIT };
  }

  async syncFromCrm(actor: AuthUser, cusId: string): Promise<CustomerAccount> {
    const customer = await this.auth.refreshCustomer(
      actor.id,
      await this.find(cusId),
    );
    await this.record(actor, 'CUSTOMER_SYNC', cusId);
    return toAccount(customer);
  }

  async setActive(
    actor: AuthUser,
    cusId: string,
    isActive: boolean,
    now: Date = new Date(),
  ): Promise<CustomerAccount> {
    const customer = await this.find(cusId);
    if (customer.isActive === isActive) return toAccount(customer);
    if (!isActive) await this.assertNoBookingLeft(cusId, now);
    const updated = await this.prisma.cRMCustomer.update({
      where: { cusId },
      data: { isActive, updatedBy: actor.id, updatedDate: now },
    });
    await this.record(
      actor,
      isActive ? 'CUSTOMER_ACTIVATE' : 'CUSTOMER_DEACTIVATE',
      cusId,
    );
    return toAccount(updated);
  }

  private async find(cusId: string): Promise<CRMCustomer> {
    const customer = await this.prisma.cRMCustomer.findUnique({
      where: { cusId },
    });
    if (!customer) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'RECORD_NOT_FOUND',
        'Customer not found',
      );
    }
    return customer;
  }

  // ปิดบัญชีแล้วลูกค้าเข้าสู่ระบบไม่ได้ (เปิดตั๋วหรือชำระรายวันไม่ได้) จึงต้องไม่มีการจองที่ยังใช้อยู่
  // รอบสุดท้ายของวันจบหลังเที่ยงคืน จึงนับตั้งแต่วันบริการเมื่อวาน
  private async assertNoBookingLeft(cusId: string, now: Date): Promise<void> {
    const yesterday = toDbDate(todayInBangkok(now));
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const left = await this.prisma.bookingHeader.count({
      where: {
        bookingCusId: cusId,
        bookingStatus: BOOKING_ACTIVE,
        details: { some: { usageDate: { gte: yesterday } } },
      },
    });
    if (left > 0) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'CUSTOMER_HAS_BOOKINGS',
        'This customer still has bookings in use or coming up',
      );
    }
  }

  private record(actor: AuthUser, action: string, cusId: string) {
    return this.audit.record({
      actor: actor.id,
      action,
      entity: 'customer',
      entityId: cusId,
    });
  }
}
