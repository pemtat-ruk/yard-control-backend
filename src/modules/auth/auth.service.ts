import { HttpStatus, Injectable } from '@nestjs/common';
import type { CRMCustomer, Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { recordSystemLog } from '../../common/system-error-log.js';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CrmClient, type CrmCustomer } from '../crm/crm.client.js';
import type { AuthUser } from './auth.types.js';
import {
  customerName,
  cusTypeOf,
  formatSubject,
  nextCusId,
  parseSubject,
  splitName,
  userTypeOf,
} from './domain/customer.js';
import { CUSTOMER_PERMISSIONS, type UserType } from './domain/permissions.js';
import { isEmployeeActive } from './domain/employee-status.js';
import { verifyPassword } from './domain/password.js';
import { MATRIX_SELECT, permissionsOf } from './domain/role-permissions.js';
import { departmentOfRoles } from './domain/roles.js';
import { EndedSessions } from './ended-sessions.service.js';
import {
  createSessionToken,
  verifySessionToken,
  type Session,
} from './domain/session-token.js';
import type {
  LoginDto,
  RegisterDto,
  VerifyCustomerDto,
} from './dto/auth.dto.js';

// ผู้ขอใช้บริการที่ฝ่ายบริการลูกค้าจองแทนได้ (รูปเดียวกับผลค้นหาใน GET /bookings/customers)
export type VerifiedCustomer = {
  id: string;
  name: string;
  phone: string | null;
  userType: UserType;
};

export function toCustomerUser(customer: CRMCustomer): AuthUser {
  const type = userTypeOf(customer.cusType);
  return {
    id: customer.cusId,
    name: customerName(customer),
    type,
    department: null,
    phone: customer.telephone,
    laborCardNo: type === 'GREEN_SHIRT' ? customer.laborCode : null,
    employeeCode: null,
    permissions: CUSTOMER_PERMISSIONS,
  };
}

// ข้อความเดียวกันทุกกรณี ไม่บอกว่าผิดที่ช่องไหนหรือบัญชีมีอยู่หรือไม่
function invalidCredentials(): ApiException {
  return new ApiException(
    HttpStatus.UNAUTHORIZED,
    'AUTH_INVALID_CREDENTIALS',
    'Invalid credentials',
  );
}

function laborCardRequired(): ApiException {
  return new ApiException(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Request body is invalid',
    ['laborCardNo is required for green-shirt workers'],
  );
}

function notInCrm(): ApiException {
  return new ApiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'REGISTER_NOT_IN_CRM',
    'No matching customer record in CRM',
  );
}

function lineNotRegistered(): ApiException {
  return new ApiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'LINE_NOT_REGISTERED',
    'No registered buyer is linked to this LINE account',
  );
}

function customerInactive(): ApiException {
  return new ApiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'CUSTOMER_INACTIVE',
    'This customer account is disabled',
  );
}

function typeMismatch(): ApiException {
  return new ApiException(
    HttpStatus.CONFLICT,
    'CUSTOMER_TYPE_MISMATCH',
    'This phone number is registered as another customer type',
  );
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crm: CrmClient,
    private readonly audit: AuditService,
    private readonly endedSessions: EndedSessions,
  ) {}

  async login(dto: LoginDto): Promise<{ user: AuthUser; token: string }> {
    const user =
      dto.userType === 'EMPLOYEE'
        ? await this.loginEmployee(dto)
        : await this.loginCustomer(dto);
    if (!user) throw invalidCredentials();
    return this.startSession(user);
  }

  // เข้าสู่ระบบด้วย LINE (ผู้ซื้อเท่านั้น): LINE userId ที่ LINE ยืนยันแล้ว → ผู้ซื้อที่ผูก LINE นี้ใน CRM
  // แล้วเพิ่ม/อัปเดต CRMCustomer ด้วยเบอร์จาก CRM เหมือนเข้าด้วยเบอร์ — ไม่ต้องเพิ่มตาราง
  async loginWithLine(
    lineUserId: string,
  ): Promise<{ user: AuthUser; token: string }> {
    const found = await this.crm.findBuyerByLineUserId(lineUserId);
    if (!found?.customer.registered) throw lineNotRegistered();
    const customer = await this.saveCrmCustomer(
      found.customer,
      'BUYER',
      found.phone,
      undefined,
      null,
    );
    // null = เบอร์นี้เปิดสิทธิ์ไว้เป็นแรงงาน — ไม่สลับประเภทให้เอง
    if (!customer) throw lineNotRegistered();
    if (!customer.isActive) throw customerInactive();
    return this.startSession(toCustomerUser(customer), { method: 'LINE' });
  }

  private async startSession(
    user: AuthUser,
    detail?: Record<string, string>,
  ): Promise<{ user: AuthUser; token: string }> {
    await this.audit.record({
      actor: user.id,
      action: 'LOGIN',
      entity: 'user',
      entityId: user.id,
      ...(detail ? { detail } : {}),
    });
    const subject = formatSubject({
      kind: user.type === 'EMPLOYEE' ? 'EMPLOYEE' : 'CUSTOMER',
      code: user.id,
    });
    const token = createSessionToken(
      subject,
      env.authSecret,
      env.sessionTtlHours,
      new Date(),
    );
    return { user, token };
  }

  // พนักงาน: ข้อมูลจาก vwEmployee_List ของบริษัท สิทธิ์จาก Accounts_Roles
  // Password ใน view จริงเป็นข้อความธรรมดา (domain/password.ts รองรับทั้งแบบนี้และ hash ของ view จำลอง)
  private async loginEmployee(dto: LoginDto): Promise<AuthUser | null> {
    if (!dto.employeeCode || !dto.password) return null;
    const empCode = dto.employeeCode.trim().toUpperCase();
    const employee = await this.prisma.employeeView.findUnique({
      where: { empCode },
    });
    if (!employee) return null;

    // ใส่รหัสผ่านผิด: บันทึกลง SystemErrorLog ให้ตรวจย้อนหลังได้ (ไม่ล็อกบัญชี — การเดาถี่ๆ ถูกจำกัดที่ controller ต่อบัญชี)
    if (!verifyPassword(dto.password, employee.password)) {
      await recordSystemLog(this.prisma, {
        level: 'WARNING',
        module: 'Auth',
        functionName: 'login',
        code: 'LOGIN_FAILED',
        message: 'Wrong password',
        referenceType: 'LOGIN',
        referenceId: empCode,
      });
      return null;
    }
    return this.loadEmployee(empCode);
  }

  // พนักงานที่ใช้ระบบได้ = ยังทำงานอยู่ และมีกลุ่มสิทธิ์ใน Accounts_Roles อย่างน้อย 1 กลุ่ม
  async loadEmployee(empCode: string): Promise<AuthUser | null> {
    const [employee, accounts] = await Promise.all([
      this.prisma.employeeView.findUnique({ where: { empCode } }),
      this.prisma.accounts_Roles.findMany({
        where: { empCode, role: { isActive: true } },
        include: {
          role: {
            include: {
              // Permission_Actions ไม่มี Is_Active ตาม DDL ของ SA — ทุกสิทธิ์ใน matrix ใช้ได้
              permissions: { select: MATRIX_SELECT },
            },
          },
        },
      }),
    ]);
    if (!employee || !isEmployeeActive(employee.empStatus)) return null;
    if (accounts.length === 0) return null;

    const permissions = permissionsOf(
      accounts.flatMap((account) => account.role.permissions),
    );
    return {
      id: employee.empCode,
      name: employee.empName.trim(), // view จริงเป็น char เติมช่องว่างท้าย
      type: 'EMPLOYEE',
      department: departmentOfRoles(
        accounts.map((account) => account.role.roleName),
      ),
      phone: null,
      laborCardNo: null,
      employeeCode: employee.empCode,
      permissions,
    };
  }

  private async loginCustomer(dto: LoginDto): Promise<AuthUser | null> {
    const laborCardNo =
      dto.userType === 'GREEN_SHIRT' ? dto.laborCardNo?.trim() : undefined;
    if (!dto.phone || (dto.userType === 'GREEN_SHIRT' && !laborCardNo)) {
      return null;
    }
    const customer = await this.syncCustomerFromCrm(
      dto.userType,
      dto.phone,
      laborCardNo,
      null,
    );
    if (!customer || !customer.isActive) return null;
    return toCustomerUser(customer);
  }

  // Workflow ข้อ 1: ผู้ขอใช้บริการถูกตรวจกับ CRM ทุกครั้งที่เข้าสู่ระบบ
  // ไม่พบใน CRM = เข้าไม่ได้; พบแล้วเพิ่มหรืออัปเดต CRMCustomer ให้ตรงกับ CRM
  // null = เบอร์นี้เปิดสิทธิ์ไว้เป็นผู้ใช้อีกประเภท — ไม่สลับประเภทให้เอง
  // TODO: [ถาม ข้อ 2] ยืนยันตัวด้วยเบอร์โทรอย่างเดียวตามเอกสาร ยังไม่มี OTP
  private async syncCustomerFromCrm(
    userType: UserType,
    phone: string,
    laborCardNo: string | undefined,
    actor: string | null,
  ): Promise<CRMCustomer | null> {
    const crmCustomer = await this.findInCrm(userType, phone, laborCardNo);
    return this.saveCrmCustomer(
      crmCustomer,
      userType,
      phone,
      laborCardNo,
      actor,
    );
  }

  // เพิ่มหรืออัปเดต CRMCustomer จากข้อมูล CRM ที่ตรวจแล้ว (เข้าสู่ระบบ / จองแทน / นำเข้าไฟล์)
  // tx: บันทึกพร้อมรายการอื่น ถ้าไม่สำเร็จลูกค้าและประวัติถูกยกเลิกด้วย
  async saveCrmCustomer(
    crmCustomer: CrmCustomer,
    userType: UserType,
    phone: string,
    laborCardNo: string | undefined,
    actor: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<CRMCustomer | null> {
    const client = tx ?? this.prisma;
    const cusType = cusTypeOf(userType);
    const crmName = splitName(crmCustomer.fullName);

    const existing = await client.cRMCustomer.findUnique({
      where: { telephone: phone },
    });
    if (!existing) {
      const created = await this.createCustomer(
        {
          cusType,
          telephone: phone,
          laborCode: laborCardNo ?? null,
          coatNo: crmCustomer.coatNo ?? null,
          ...crmName,
          createdBy: actor,
        },
        tx,
      );
      await this.audit.record(
        {
          actor: actor ?? created.cusId,
          action: 'REGISTER',
          entity: 'customer',
          entityId: created.cusId,
        },
        tx,
      );
      return created;
    }
    if (existing.cusType !== cusType) return null;

    // CRM ไม่มีชื่อหรือเบอร์เสื้อ = คงค่าเดิมไว้
    const name =
      crmName.firstName === ''
        ? { firstName: existing.firstName, lastName: existing.lastName }
        : crmName;
    const coatNo = crmCustomer.coatNo ?? existing.coatNo;
    const upToDate =
      existing.firstName === name.firstName &&
      existing.lastName === name.lastName &&
      (existing.laborCode ?? undefined) === laborCardNo &&
      coatNo === existing.coatNo;
    if (upToDate) return existing;
    return client.cRMCustomer.update({
      where: { id: existing.id },
      data: {
        ...name,
        laborCode: laborCardNo ?? null,
        coatNo,
        updatedBy: actor ?? existing.cusId,
        updatedDate: new Date(),
      },
    });
  }

  // หน้ารายชื่อผู้ขอใช้บริการ และก่อนจองแทน: ดึงข้อมูลล่าสุดจาก CRM ด้วยเบอร์/บัตรที่มีอยู่ (ไม่เปิดบัญชีที่ปิดไว้)
  async refreshCustomer(
    actor: string,
    customer: CRMCustomer,
  ): Promise<CRMCustomer> {
    const userType = userTypeOf(customer.cusType);
    const laborCardNo =
      userType === 'GREEN_SHIRT'
        ? (customer.laborCode ?? undefined)
        : undefined;
    if (
      !customer.telephone ||
      (userType === 'GREEN_SHIRT' && laborCardNo === undefined)
    ) {
      throw notInCrm();
    }
    const updated = await this.syncCustomerFromCrm(
      userType,
      customer.telephone,
      laborCardNo,
      actor,
    );
    if (!updated) throw typeMismatch();
    return updated;
  }

  // ต้องพบใน CRM และลงทะเบียนแล้ว (Status 1) — แรงงานค้นด้วยบัตรแรงงาน + เบอร์, ผู้ซื้อค้นด้วยเบอร์
  private async findInCrm(
    userType: UserType,
    phone: string,
    laborCardNo: string | undefined,
  ): Promise<CrmCustomer> {
    const crmCustomer = await this.crm.findCustomer({
      userType: userType === 'GREEN_SHIRT' ? 'GREEN_SHIRT' : 'BUYER',
      phone,
      laborCardNo,
    });
    if (!crmCustomer) throw notInCrm();
    if (!crmCustomer.registered) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CRM_NOT_REGISTERED',
        'The customer is in CRM but has not registered yet',
      );
    }
    return crmCustomer;
  }

  // CusId รันต่อจากรหัสล่าสุด (C00001) — ล็อกแถวล่าสุดไว้ กันสองคำขอได้รหัสเดียวกัน
  private createCustomer(
    data: {
      cusType: string;
      telephone: string;
      laborCode: string | null;
      coatNo: number | null;
      firstName: string;
      lastName: string | null;
      createdBy: string | null;
    },
    client?: Prisma.TransactionClient,
  ): Promise<CRMCustomer> {
    const create = async (tx: Prisma.TransactionClient) => {
      const [last] = await tx.$queryRaw<{ CusId: string }[]>`
        SELECT TOP 1 CusId FROM CRMCustomer WITH (UPDLOCK, HOLDLOCK)
        ORDER BY CusId DESC`;
      const cusId = nextCusId(last?.CusId ?? null);
      return tx.cRMCustomer.create({
        data: { ...data, cusId, createdBy: data.createdBy ?? cusId },
      });
    };
    return client ? create(client) : this.prisma.$transaction(create);
  }

  // Workflow ข้อ 3 / Screen Design "จองแทน": ฝ่ายบริการลูกค้ากด "ตรวจสอบข้อมูล" ด้วยประเภทลูกค้า + บัตรแรงงาน/เบอร์โทร
  // ตรวจกับ CRM แบบเดียวกับตอนลูกค้าเข้าสู่ระบบ — พบแล้วเพิ่ม/อัปเดตให้ จองแทนได้แม้ลูกค้าไม่เคยเข้าสู่ระบบ
  async verifyCustomer(
    actor: AuthUser,
    dto: VerifyCustomerDto,
  ): Promise<VerifiedCustomer> {
    const laborCardNo = dto.laborCardNo?.trim();
    if (dto.userType === 'GREEN_SHIRT' && !laborCardNo) {
      throw laborCardRequired();
    }
    const customer = await this.syncCustomerFromCrm(
      dto.userType,
      dto.phone,
      dto.userType === 'GREEN_SHIRT' ? laborCardNo : undefined,
      actor.id,
    );
    // เบอร์นี้เปิดสิทธิ์ไว้เป็นผู้ใช้อีกประเภท — ให้เจ้าหน้าที่เลือกประเภทให้ถูก ไม่สลับให้เอง
    if (!customer) throw typeMismatch();
    return this.toVerified(actor, customer);
  }

  // เลือกจากรายชื่อที่เคยใช้บริการ: ตรวจกับ CRM ด้วยเบอร์/บัตรที่บันทึกไว้ เหมือนกรอกเอง
  async verifyKnownCustomer(
    actor: AuthUser,
    cusId: string,
  ): Promise<VerifiedCustomer> {
    const known = await this.prisma.cRMCustomer.findUnique({
      where: { cusId },
    });
    if (!known) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BOOKING_CUSTOMER_INVALID',
        'Customer not found or not registered',
      );
    }
    return this.toVerified(actor, await this.refreshCustomer(actor.id, known));
  }

  private async toVerified(
    actor: AuthUser,
    customer: CRMCustomer,
  ): Promise<VerifiedCustomer> {
    if (!customer.isActive) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CUSTOMER_INACTIVE',
        'This customer account is disabled',
      );
    }
    await this.audit.record({
      actor: actor.id,
      action: 'CUSTOMER_VERIFY',
      entity: 'customer',
      entityId: customer.cusId,
    });
    return {
      id: customer.cusId,
      name: customerName(customer),
      phone: customer.telephone,
      userType: userTypeOf(customer.cusType),
    };
  }

  // ข้อ 1: ต้องพบข้อมูลใน CRM ก่อน จึงเปิดสิทธิ์ใช้งานใน YCS
  async register(dto: RegisterDto): Promise<void> {
    const laborCardNo =
      dto.userType === 'GREEN_SHIRT' ? dto.laborCardNo?.trim() : undefined;
    if (dto.userType === 'GREEN_SHIRT' && !laborCardNo) {
      throw laborCardRequired();
    }
    await this.findInCrm(dto.userType, dto.phone, laborCardNo);

    const existing = await this.prisma.cRMCustomer.findUnique({
      where: { telephone: dto.phone },
    });
    // เปิดสิทธิ์ไว้เป็นอีกประเภท: บอกให้เลือกประเภทให้ถูก — "ลงทะเบียนแล้ว เข้าสู่ระบบได้เลย" จะพาไปเข้าแท็บเดิมแล้วเข้าไม่ได้
    if (existing && existing.cusType !== cusTypeOf(dto.userType)) {
      throw typeMismatch();
    }
    if (existing) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'REGISTER_ALREADY_EXISTS',
        'This customer is already registered',
      );
    }
    await this.syncCustomerFromCrm(dto.userType, dto.phone, laborCardNo, null);
  }

  // session ที่ยังใช้ได้: ลายเซ็นถูก ยังไม่หมดอายุ และยังไม่ได้ออกจากระบบ
  private sessionOf(token: string | undefined): Session | null {
    const session = verifySessionToken(token, env.authSecret, new Date());
    return session && !this.endedSessions.has(session.id) ? session : null;
  }

  async logout(token: string | undefined): Promise<void> {
    const session = this.sessionOf(token);
    if (session) await this.endedSessions.end(session);
  }

  async findUserByToken(token: string | undefined): Promise<AuthUser | null> {
    const session = this.sessionOf(token);
    const subject = session && parseSubject(session.subject);
    if (!subject) return null;
    if (subject.kind === 'EMPLOYEE') return this.loadEmployee(subject.code);
    const customer = await this.prisma.cRMCustomer.findUnique({
      where: { cusId: subject.code },
    });
    return customer?.isActive ? toCustomerUser(customer) : null;
  }
}
