import 'dotenv/config';
import { PrismaMssql } from '@prisma/adapter-mssql';
import { PrismaClient, type Prisma } from '@prisma/client';
import { toDbDate } from './common/service-date.js';
import { env } from './config/env.js';
import { formatCusId } from './modules/auth/domain/customer.js';
import { hashPassword } from './modules/auth/domain/password.js';
import { ROLE_NAMES, type RoleName } from './modules/auth/domain/roles.js';
import { SA_ACTIONS, saRowsOf } from './modules/auth/domain/sa-permissions.js';
import { DEFAULT_SCHEDULE } from './modules/booking/domain/rounds.js';
import { roundRows } from './modules/layout/domain/round-set.js';
import { REAL_LOTS, slotCodesOf } from './modules/yard/domain/lot-layouts.js';

// ข้อมูลตั้งต้นสำหรับเครื่องพัฒนาและเซิร์ฟเวอร์ทดสอบ: npm run db:seed (รันซ้ำได้ ไม่สร้างซ้ำ ไม่เขียนทับของเดิม)
// ค่าคงที่ตาม Master data ของ SA + ลานจริงของตลาด (yard/domain/lot-layouts.ts) + บัญชีทดสอบ
const SEED_BY = 'SEED';
// ชุดรอบ / เวอร์ชันผังแรกมีผลตั้งแต่วันนี้ย้อนไปพอ — ครอบคลุมการจองและรายงานย้อนหลังบนเครื่องทดสอบ
const FIRST_EFFECTIVE_DATE = '2026-01-01';
const FIRST_ROUND_NO = 'R2026-01-0001';
// SEED_TARGET=sa: ฐานข้อมูลของ SA (YCSDB) — Master/Roles/สิทธิ์/เมนูของ SA มีอยู่แล้ว และ vwEmployee_List อ่านจาก ICORD2 ของบริษัท
// จึงไม่แตะ Roles / Permission_Actions / Role_Permission_Matrix / ชื่อเมนู และห้ามเขียน view พนักงานเด็ดขาด
const SA_DATABASE = process.env.SEED_TARGET === 'sa';

// ───────── Master data (Program Specification_YCS – Master) ─────────

const BOOKING_TYPES = [
  { bookingType: 'S', bookingTypeTh: 'จองระยะสั้น', bookingTypeEn: 'Short' },
  { bookingType: 'L', bookingTypeTh: 'จองระยะยาว', bookingTypeEn: 'Long' },
];
const PAYMENT_TYPES = [
  {
    paymentType: 'F',
    paymentTypeTh: 'ชำระเต็มจำนวน',
    paymentTypeEn: 'Full Payment',
  },
  {
    paymentType: 'D',
    paymentTypeTh: 'ชำระวันต่อวัน',
    paymentTypeEn: 'Daily Payment',
  },
];
const PAYMENT_STATUSES = [
  { paymentStatus: 'W', paymentStatusTh: 'รอชำระ', paymentStatusEn: 'Waiting' },
  { paymentStatus: 'P', paymentStatusTh: 'ชำระแล้ว', paymentStatusEn: 'Paid' },
  {
    paymentStatus: 'O',
    paymentStatusTh: 'เกินกำหนดชำระ',
    paymentStatusEn: 'Overdue',
  },
  {
    paymentStatus: 'C',
    paymentStatusTh: 'ถูกยกเลิก',
    paymentStatusEn: 'Cancel',
  },
];
const BOOKING_STATUSES = [
  { bookingStatus: 'A', bookingTh: 'ปกติ', bookingEn: 'Active' },
  { bookingStatus: 'C', bookingTh: 'ยกเลิก', bookingEn: 'Cancel' },
];
// คำอธิบายกลุ่มตาม Master data พ.ย. 2569
const ROLE_DESCRIPTIONS: Record<RoleName, string> = {
  'General User': 'ผู้ใช้งานทั่วไป',
  'Admin Staff': 'พนักงาน (ฝ่ายบริการลูกค้า) นำเข้าข้อมูลจองให้ลูกค้าประจำ',
  'Admin Manager': 'ผู้จัดการ ฝ่ายบริการลูกค้า',
  'IT Master': 'พนักงานฝ่าย IT ที่มีสิทธิ์ตั้งค่าในระบบ',
  'Operation Inspector':
    'ผู้ตรวจสอบหน้างาน ตรวจสอบการใช้ช่องจอด/บันทึกการค่าปรับ',
  'Operation Manager':
    'ผู้จัดการงานปฏิบัติการ สำหรับอนุมัติ/ยกเลิกรายการที่เกี่ยวข้องกับการตรวจสอบหน้างาน',
  'Executive Viewer': 'ผู้บริหารสำหรับดูข้อมูล',
  CRM: 'ผู้ขอใช้บริการ',
};
// สถานะช่องจอด (Master data: ParkingSlotStatus ของ SA) [รหัส, ชื่อ, คำอธิบาย, สีลูกค้า (ไทย, อังกฤษ, รหัส), สีพนักงาน (ไทย, อังกฤษ, รหัส)]
// สงวนสิทธิ์: ลูกค้าเห็นดำ (เหมือนปิด) พนักงานเห็นฟ้า
const SLOT_STATUSES = [
  [
    'AVAILABLE',
    'ว่าง',
    'ช่องจอดว่าง(Available)',
    'เขียว',
    'Green',
    '#008000',
    'เขียว',
    'Green',
    '#008000',
  ],
  [
    'OCCUPIED',
    'ไม่ว่าง',
    'ช่องจอดไม่ว่าง / มีรถจอด (Occupied)',
    'แดง',
    'Red',
    '#dc143c',
    'แดง',
    'Red',
    '#dc143c',
  ],
  [
    'CLOSED',
    'ปิดใช้งาน',
    'ช่องจอดปิดใช้งาน (Closed)',
    'ดำ',
    'Black',
    '#000000',
    'ดำ',
    'Black',
    '#000000',
  ],
  [
    'OVERTIME',
    'หมดเวลา',
    'ช่องจอดหมดเวลาบริการ (Overtime)',
    'เหลือง',
    'Yellow',
    '#FFFF00',
    'เหลือง',
    'Yellow',
    '#FFFF00',
  ],
  [
    'RESERVED',
    'สงวนสิทธิ์',
    'ช่องจอดที่จัดสรร/สงวนสิทธิ์ (Reserved)',
    'ดำ',
    'Black',
    '#000000',
    'ฟ้า',
    'Sky Blue',
    '#87CEEB',
  ],
] as const;
// เมนูย่อย (Master data: Menu_Sub_Groups) [ชื่อไทย, ชื่ออังกฤษ, ลำดับเมนูหลัก]
const SUB_MENUS = [
  ['บันทึกค่าปรับ', 'Fine Entry', 7],
  ['รายการ Blacklist', 'Blacklist', 7],
  ['รายงานข้อมูลการจอง', 'Booking Report', 8],
  ['รายงานสรุปยอดการชำระเงิน', 'Payment Report', 8],
  ['รายงานข้อมูลค่าปรับ', 'Fine Report', 8],
  ['รายชื่อผู้ใช้งาน(พนักงาน)/จัดการกลุ่มสิทธิ์ผู้ใช้งาน', 'Employee', 11],
  ['รายชื่อผู้ขอใช้บริการ', 'CRMCustomer', 11],
  ['กำหนดสิทธิ์สำหรับกลุ่มผู้ใช้งาน', 'Group Permissions', 11],
  ['Matrix สิทธิ์ตามกลุ่มผู้ใช้งาน', 'Permission Matrix', 11],
] as const;
// รหัสสิทธิ์ของ YCS ที่ใช้ก่อนเปลี่ยนมาใช้รหัสของ SA (30 พ.ย. 2569) — seedRoles แปลงให้ครั้งเดียว
const LEGACY_ACTIONS = [
  'BOOKING_CREATE_SELF',
  'BOOKING_CREATE_ON_BEHALF',
  'BOOKING_IMPORT_LONG_TERM',
  'LAYOUT_TOGGLE',
  'LAYOUT_EDIT',
  'PRICING_MANAGE',
  'SLOT_INSPECT',
  'REPORT_VIEW',
  'SETTINGS_MANAGE',
];
const MENUS = [
  ['ตารางการจอง', 'Calendar'],
  ['จองช่องจอด', 'Booking'],
  ['นำเข้าข้อมูลจอง(ลูกค้าประจำ)', 'ImportFile'],
  ['รายการจอง/ค่าปรับ', 'Booking&Fine'],
  ['รายการรอชำระเงิน', 'PendingPayment'],
  ['ตรวจสอบลานจอด', 'Parking'],
  ['ค่าปรับ', 'Fine'],
  ['รายงาน', 'Report'],
  ['แดชบอร์ด', 'Dashboard'],
  ['คู่มือการใช้งาน', 'Manual'],
  ['ตั้งค่าระบบ', 'Setting'],
];
const NOTIFICATION_SETTINGS = [
  {
    notiType: 'PAYMENT_DUE',
    notiNameTh: 'แจ้งเตือนชำระเงิน',
    notiChannel: 'WEB',
    notiBeforeMinute: 30,
  },
  {
    notiType: 'PARKING_END_CUSTOMER',
    notiNameTh: 'แจ้งเตือนลูกค้าก่อนหมดเวลาใช้งานช่องจอด',
    notiChannel: 'WEB',
    notiBeforeMinute: env.notifyBeforeMinutes,
  },
  {
    notiType: 'PARKING_END_INSPECTOR',
    notiNameTh: 'แจ้งเตือนผู้ตรวจสอบเมื่อหมดเวลาใช้งานช่องจอด',
    notiChannel: 'WEB',
    notiBeforeMinute: 0,
  },
  // ชนิดที่ไม่มีเวลาเตือนล่วงหน้า — มีแถวไว้ให้ NotificationLog อ้าง NotiID
  {
    notiType: 'BOOKING_CANCELLED',
    notiNameTh: 'แจ้งลูกค้าเมื่อการจองถูกยกเลิกเพราะเกินกำหนดชำระ',
    notiChannel: 'WEB',
    notiBeforeMinute: null,
  },
  {
    notiType: 'FINE_ISSUED',
    notiNameTh: 'แจ้งลูกค้าเมื่อถูกบันทึกค่าปรับ',
    notiChannel: 'WEB',
    notiBeforeMinute: null,
  },
  {
    notiType: 'OVERTIME_WARNING',
    notiNameTh: 'แจ้งลูกค้าเมื่อผู้ตรวจพบจอดเกินเวลา ให้ย้ายรถ',
    notiChannel: 'WEB',
    notiBeforeMinute: null,
  },
  {
    notiType: 'PAYMENT_SUCCESS',
    notiNameTh: 'แจ้งลูกค้าเมื่อชำระค่าจองสำเร็จ',
    notiChannel: 'WEB',
    notiBeforeMinute: null,
  },
  {
    notiType: 'PAYMENT_UNMATCHED',
    notiNameTh: 'แจ้งฝ่ายบริการลูกค้าเมื่อเงินเข้าแต่ระบบรับไม่ได้',
    notiChannel: 'WEB',
    notiBeforeMinute: null,
  },
];
const POLICIES = [
  { policyCode: 'ADVANCE_BOOKING_DAY', policyValue: 7, unit: 'day' },
];

// ───────── บัญชีทดสอบ ─────────
// ตรงกับปุ่ม "เข้าสู่ระบบด่วน" ของ frontend (src/components/auth/dev-quick-login.tsx)
// ⚠️ ระบบทดสอบเท่านั้น — บน server จริงพนักงานมาจาก vwEmployee_List ของบริษัท และต้องลบลูกค้าตัวอย่าง
const DEMO_EMPLOYEE_PASSWORD = 'ycs-demo-1234';
const EMPLOYEES: {
  code: string;
  name: string;
  dept: string;
  role: RoleName;
}[] = [
  {
    code: 'CS001',
    name: 'วิไล พรหมมา',
    dept: 'ฝ่ายบริการลูกค้า',
    role: 'Admin Staff',
  },
  {
    code: 'YD001',
    name: 'ประเสริฐ ทองคำ',
    dept: 'ฝ่ายจัดพื้นที่',
    role: 'Operation Inspector',
  },
  { code: 'IT001', name: 'มาลี ศรีสุข', dept: 'ฝ่าย IT', role: 'IT Master' },
];
const DEMO_CUSTOMERS = [
  {
    cusType: 'buyer',
    telephone: '0800000001',
    firstName: 'ลูกค้า',
    lastName: '0001',
  },
  {
    cusType: 'Labor',
    telephone: '0800000002',
    laborCode: 'LB9001',
    firstName: 'ลูกค้า',
    lastName: '0002',
  },
];

async function seedMasters(prisma: PrismaClient): Promise<void> {
  for (const row of BOOKING_TYPES) {
    await prisma.bookingType.upsert({
      where: { bookingType: row.bookingType },
      update: {},
      create: { ...row, createdBy: SEED_BY },
    });
  }
  for (const row of PAYMENT_TYPES) {
    await prisma.paymentType.upsert({
      where: { paymentType: row.paymentType },
      update: {},
      create: { ...row, createdBy: SEED_BY },
    });
  }
  for (const row of PAYMENT_STATUSES) {
    await prisma.paymentStatus.upsert({
      where: { paymentStatus: row.paymentStatus },
      update: {},
      create: { ...row, createBy: SEED_BY },
    });
  }
  for (const row of BOOKING_STATUSES) {
    await prisma.bookingStatus.upsert({
      where: { bookingStatus: row.bookingStatus },
      update: {},
      create: { ...row, createBy: SEED_BY },
    });
  }
  for (const row of POLICIES) {
    await prisma.bookingPolicy.upsert({
      where: { policyCode: row.policyCode },
      update: {},
      create: { ...row, createBy: SEED_BY },
    });
  }
  if ((await prisma.notificationSetting.count()) === 0) {
    await prisma.notificationSetting.createMany({
      data: NOTIFICATION_SETTINGS.map((row) => ({
        ...row,
        effectiveDate: toDbDate(FIRST_EFFECTIVE_DATE),
        createBy: SEED_BY,
      })),
    });
  }
  for (const [
    code,
    nameTh,
    description,
    cusColorTh,
    cusColorEn,
    cusColorCode,
    empColorTh,
    empColorEn,
    empColorCode,
  ] of SLOT_STATUSES) {
    await prisma.parkingSlotStatus.upsert({
      where: { statusCode: code },
      update: {},
      create: {
        statusCode: code,
        statusNameTh: nameTh,
        statusNameEn: code,
        description,
        cusColorTh,
        cusColorEn,
        cusColorCode,
        empColorTh,
        empColorEn,
        empColorCode,
        createdBy: SEED_BY,
      },
    });
  }
  if ((await prisma.menu_Groups.count()) === 0) {
    await prisma.menu_Groups.createMany({
      data: MENUS.map(([th, en], index) => ({
        menuNameTh: th,
        menuNameEn: en,
        routePath: `/${en}`,
        sequenceNo: index + 1,
        createdBy: SEED_BY,
      })),
    });
  }
  // ฐานข้อมูลที่มีเมนูอยู่แล้ว: เติม Route_Path และชื่อตาม Master data ล่าสุด (จับคู่ด้วยลำดับเมนู)
  for (const [index, [th, en]] of SA_DATABASE ? [] : MENUS.entries()) {
    await prisma.menu_Groups.updateMany({
      where: { sequenceNo: index + 1 },
      data: { menuNameTh: th, menuNameEn: en, routePath: `/${en}` },
    });
  }
  if ((await prisma.menu_Sub_Groups.count()) === 0) {
    const menus = await prisma.menu_Groups.findMany({
      select: { menuId: true, sequenceNo: true },
    });
    const menuIdOf = new Map(
      menus.map((menu) => [menu.sequenceNo, menu.menuId]),
    );
    let previousMenu = 0;
    let sequenceNo = 0;
    for (const [th, en, menuSequence] of SUB_MENUS) {
      sequenceNo = menuSequence === previousMenu ? sequenceNo + 1 : 1;
      previousMenu = menuSequence;
      const menuId = menuIdOf.get(menuSequence);
      if (menuId === undefined) continue;
      await prisma.menu_Sub_Groups.create({
        data: {
          menuSubNameTh: th,
          menuSubNameEn: en,
          sequenceNo,
          menuId,
          createdBy: SEED_BY,
        },
      });
    }
  }

  // อัตราค่าปรับจอดเกินเวลา (FineRate): 200 บาทต่อรอบที่เกินต่อช่อง — ฝ่าย IT เปลี่ยนได้ที่หน้าตั้งค่า
  const fineRates = await prisma.fineRate.count({
    where: { fineCategory: 'OVERTIME' },
  });
  if (fineRates === 0) {
    await prisma.fineRate.create({
      data: { fineCategory: 'OVERTIME', fineAmount: 200, createdBy: SEED_BY },
    });
  }
}

// กลุ่มสิทธิ์ 8 กลุ่ม + สิทธิ์ของแต่ละกลุ่มตาม Master data ของ SA (ไม่ใช้กับฐานข้อมูลของ SA ซึ่งมีอยู่แล้ว)
async function seedRoles(
  prisma: Prisma.TransactionClient,
): Promise<Map<RoleName, bigint>> {
  const actions = new Map<string, bigint>();
  for (const { code, name, menuId, menuSubId } of SA_ACTIONS) {
    const menu = { menuId, menuSubId: menuSubId === 0n ? null : menuSubId };
    const action = await prisma.permission_Actions.upsert({
      where: { actionCode: code },
      update: menu,
      create: {
        actionCode: code,
        actionName: name,
        createdBy: SEED_BY,
        ...menu,
      },
    });
    actions.set(code, action.actionId);
  }
  // ฐานข้อมูลที่ยังใช้รหัสเดิม: ลบรหัสเดิมแล้วตั้งสิทธิ์ใหม่ทุกกลุ่มตาม SA — ทำครั้งเดียว
  // (ครั้งถัดไปไม่มีรหัสเดิมเหลือ สิทธิ์ที่แก้จากหน้าเว็บจึงไม่ถูกทับ)
  const legacy = { actionCode: { in: LEGACY_ACTIONS } };
  await prisma.role_Permission_Matrix.deleteMany({ where: { action: legacy } });
  const { count } = await prisma.permission_Actions.deleteMany({
    where: legacy,
  });
  const converted = count > 0;
  const roles = new Map<RoleName, bigint>();
  for (const name of ROLE_NAMES) {
    const existing = await prisma.roles.findFirst({
      where: { roleName: name },
    });
    const role =
      existing ??
      (await prisma.roles.create({
        data: {
          roleName: name,
          roleDescription: ROLE_DESCRIPTIONS[name],
          createdBy: SEED_BY,
        },
      }));
    roles.set(name, role.roleId);
    if (existing) {
      // คำอธิบายตาม Master data ล่าสุด (สิทธิ์เดิมของกลุ่มไม่แตะ — อาจถูกแก้จากหน้าจัดการสิทธิ์แล้ว)
      await prisma.roles.update({
        where: { roleId: role.roleId },
        data: { roleDescription: ROLE_DESCRIPTIONS[name] },
      });
      if (!converted) continue;
    }
    await prisma.role_Permission_Matrix.createMany({
      data: saRowsOf(name).map((row) => ({
        roleId: role.roleId,
        menuId: row.menuId,
        menuSubId: row.menuSubId,
        actionId: row.action ? actions.get(row.action.code) : null,
        createdBy: SEED_BY,
      })),
    });
  }
  return roles;
}

// ชุดรอบแรก (07:01 รอบละ 4 ชม.) + ลานจริง + เวอร์ชันผังแรกของแต่ละลาน
async function seedYard(prisma: PrismaClient): Promise<void> {
  if ((await prisma.bookingRound.count()) === 0) {
    await prisma.bookingRound.createMany({
      data: roundRows(DEFAULT_SCHEDULE).map((row) => ({
        ...row,
        roundNo: FIRST_ROUND_NO,
        effectiveDate: toDbDate(FIRST_EFFECTIVE_DATE),
        createBy: SEED_BY,
      })),
    });
  }
  for (const lot of REAL_LOTS) {
    const existing = await prisma.parking.findFirst({
      where: { parkingName: lot.name },
    });
    const parkingId =
      existing?.parkingId ??
      (
        await prisma.parking.create({
          data: { parkingName: lot.name, createdBy: SEED_BY },
        })
      ).parkingId;
    const slotIds: bigint[] = [];
    for (const code of slotCodesOf(lot)) {
      const slot = await prisma.parkingSlot.upsert({
        where: { parkingId_slot: { parkingId, slot: code } },
        update: {},
        create: { parkingId, slot: code, createdBy: SEED_BY },
      });
      slotIds.push(slot.parkingSlotId);
      // ช่องสงวนสิทธิ์ตั้งต้น — ตั้งครั้งเดียว: ช่องที่มีสถานะที่ตั้งด้วยมืออยู่แล้ว (แอดมินเปิด/ปิดเอง) ไม่ทับ
      if (lot.reserved?.slots.includes(code)) {
        const controlled = await prisma.parkingSlotControl.findFirst({
          where: { parkingSlotId: slot.parkingSlotId },
        });
        if (!controlled) {
          await prisma.parkingSlotControl.create({
            data: {
              parkingSlotId: slot.parkingSlotId,
              slotStatusCode: 'RESERVED',
              startDateTime: new Date(),
              reason: lot.reserved.reason,
              createdBy: SEED_BY,
            },
          });
        }
      }
    }
    const version = await prisma.parkingLayoutVersion.findFirst({
      where: { parkingId },
    });
    if (version) continue;
    await prisma.parkingLayoutVersion.create({
      data: {
        parkingId,
        versionNo: '1',
        effectiveDate: toDbDate(FIRST_EFFECTIVE_DATE),
        createdBy: SEED_BY,
        rates: {
          create: { rateAmount: env.pricePerSlotRound, createdBy: SEED_BY },
        },
      },
    });
  }
}

async function seedAccounts(
  prisma: PrismaClient,
  roles: Map<RoleName, bigint>,
): Promise<void> {
  const password = hashPassword(DEMO_EMPLOYEE_PASSWORD);
  for (const employee of SA_DATABASE ? [] : EMPLOYEES) {
    // ข้อมูลพนักงานจำลองแทน view ของบริษัท — ปุ่มเข้าสู่ระบบด่วนใช้รหัสผ่านทดสอบ จึงตั้งกลับทุกครั้ง
    await prisma.employeeView.upsert({
      where: { empCode: employee.code },
      update: { password },
      create: {
        empCode: employee.code,
        username: employee.code,
        password,
        empName: employee.name,
        deptName: employee.dept,
        empStatus: 'A',
      },
    });
    const roleId = roles.get(employee.role) as bigint;
    await prisma.accounts_Roles.upsert({
      where: { empCode_roleId: { empCode: employee.code, roleId } },
      update: {},
      create: { empCode: employee.code, roleId, createdBy: SEED_BY },
    });
  }
  for (const [index, customer] of DEMO_CUSTOMERS.entries()) {
    await prisma.cRMCustomer.upsert({
      where: { telephone: customer.telephone },
      update: {},
      create: {
        ...customer,
        cusId: formatCusId(index + 1),
        createdBy: SEED_BY,
      },
    });
  }
}

// แปลงสิทธิ์ต้องสำเร็จทั้งหมดหรือไม่เปลี่ยนเลย (ค้างกลางทาง = พนักงานเสียสิทธิ์)
const SEED_TRANSACTION = { timeout: 60_000 };

const prisma = new PrismaClient({
  adapter: new PrismaMssql(env.databaseUrl ?? ''),
});
// กันพลาด: vwEmployee_List ที่เป็น view จริง = ฐานข้อมูลของบริษัท (อ่านจาก ICORD2)
// seed แบบปกติจะเขียนรหัสผ่านทดสอบลง view นั้น — ต้องใช้ SEED_TARGET=sa เท่านั้น
const companyView = await prisma.$queryRaw<{ n: number }[]>`
  SELECT COUNT(*) AS n FROM sys.views WHERE name = 'vwEmployee_List'`;
if (Number(companyView[0]?.n ?? 0) > 0 && !SA_DATABASE) {
  await prisma.$disconnect();
  throw new Error(
    'vwEmployee_List is a company view: run with SEED_TARGET=sa to avoid writing to other databases',
  );
}
try {
  await seedMasters(prisma);
  const roles = SA_DATABASE
    ? new Map<RoleName, bigint>()
    : await prisma.$transaction((tx) => seedRoles(tx), SEED_TRANSACTION);
  await seedYard(prisma);
  if (SA_DATABASE) {
    // ลานที่ SA สร้างไว้แต่ยังไม่มีรายการช่อง: ปิดไว้ (ไม่ลบ) ใช้ลานจริงที่มีผังช่องแล้วแทน (27 พ.ย. 2569)
    await prisma.parking.updateMany({
      where: { parkingName: { notIn: REAL_LOTS.map((lot) => lot.name) } },
      data: { isActive: false },
    });
  }
  // ผู้ขอใช้บริการทดสอบ (CRMCustomer) ใส่ทั้งสองแบบ — พนักงานทดสอบใส่เฉพาะเครื่องของเรา
  // ระบบจริงไม่สร้างบัญชีทดสอบ (รหัสผ่านอยู่ในโค้ด)
  if (env.demoMode) await seedAccounts(prisma, roles);
} finally {
  await prisma.$disconnect();
}
