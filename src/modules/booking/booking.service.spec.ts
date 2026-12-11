import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthService } from '../auth/auth.service.js';
import type { LayoutService } from '../layout/layout.service.js';
import type { PaymentService } from '../payment/payment.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { RoundsService } from '../rounds/rounds.service.js';
import { DEFAULT_SCHEDULE } from './domain/rounds.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingService } from './booking.service.js';

// ตารางรอบตั้งต้น 07:00 รอบละ 4 ชม. ราคา 100 บาท / ช่อง / รอบ
const rounds = { resolver: () => Promise.resolve(() => DEFAULT_SCHEDULE) };
const layout = {
  catalog: () =>
    Promise.resolve({
      scheduleFor: () => DEFAULT_SCHEDULE,
      priceFor: () => 100,
    }),
};

// ถือช่อง 15 นาที
const settings = { current: () => Promise.resolve({ qrTtlMinutes: 15 }) };

function serviceWith(prisma: object, auth: object = {}): BookingService {
  return new BookingService(
    prisma as PrismaService,
    {} as PaymentService,
    {} as AuditService,
    settings as unknown as SettingsService,
    rounds as unknown as RoundsService,
    layout as unknown as LayoutService,
    auth as AuthService,
  );
}

// Workflow ข้อ 3.1: มีค่าปรับค้างชำระ ไม่อนุญาตให้ใช้สิทธิ์จอด
describe('BookingService.create', () => {
  it('refuses a customer who has an unpaid fine', async () => {
    const service = serviceWith({ fine: { count: () => Promise.resolve(1) } });
    const customer: AuthUser = {
      id: 'C00007',
      name: 'ลูกค้า',
      type: 'BUYER',
      department: null,
      phone: '0800000000',
      laborCardNo: null,
      employeeCode: null,
      permissions: ['BOOKING_CREATE_SELF'],
    };
    await expect(
      service.create(customer, {
        startDate: '2026-09-01',
        endDate: '2026-09-01',
        startRound: 0,
        roundCount: 1,
        plan: 'FULL',
        slotIds: [1],
      }),
    ).rejects.toMatchObject({ code: 'BOOKING_UNPAID_FINE' });
  });

  // Workflow ข้อ 3: เลือกลูกค้าที่มีในระบบแล้ว ก็ต้องตรวจกับ CRM ใหม่
  it('checks CRM again before booking for a customer already in YCS', async () => {
    const customer = { cusId: 'C00007', isActive: true };
    const refreshCustomer = vi.fn(() =>
      Promise.reject(new Error('not in CRM')),
    );
    const countFines = vi.fn(() => Promise.resolve(0));
    const service = serviceWith(
      {
        cRMCustomer: { findUnique: () => Promise.resolve(customer) },
        fine: { count: countFines },
      },
      { refreshCustomer },
    );
    const staff = {
      id: 'CS001',
      type: 'EMPLOYEE',
      permissions: ['BOOKING_CREATE_ON_BEHALF'],
    } as AuthUser;
    await expect(
      service.create(staff, {
        startDate: '2026-09-01',
        endDate: '2026-09-01',
        startRound: 0,
        roundCount: 1,
        plan: 'FULL',
        slotIds: [1],
        customerId: 'C00007',
      }),
    ).rejects.toThrow('not in CRM');
    expect(refreshCustomer).toHaveBeenCalledWith('CS001', customer);
    expect(countFines).not.toHaveBeenCalled();
  });
});

describe('BookingService.quote', () => {
  const service = serviceWith({});
  // 23:00 ของวันที่ 31 ส.ค. ตามเวลาไทย — ก่อนถึงกำหนดชำระของทุกวัน
  const now = new Date('2026-08-31T16:00:00Z');
  // ตัวอย่างในเอกสาร: 1-30 ก.ย. 5 ช่อง 4 ชม. 100 บาท/ช่อง
  const request = {
    startDate: '2026-09-01',
    endDate: '2026-09-30',
    startRound: 0,
    roundCount: 1,
    slotCount: 5,
  };

  it('quotes the full amount for the full-payment plan', async () => {
    const quote = await service.quote({ ...request, plan: 'FULL' }, now);
    expect(quote.type).toBe('LONG');
    expect(quote.totalAmount).toBe(15000);
    expect(quote.payNowAmount).toBe(15000);
  });

  it('quotes one day up front for the daily plan', async () => {
    const quote = await service.quote({ ...request, plan: 'DAILY' }, now);
    expect(quote.totalAmount).toBe(15000);
    expect(quote.payNowAmount).toBe(500);
    expect(quote.installments[1].dueAt).toBe('2026-08-31T17:00:00.000Z');
  });

  // 23:50 + ถือช่อง 15 นาที = 00:05: วันแรกครบกำหนด 00:00 จึงต้องชำระพร้อมกัน ไม่งั้นชำระทันแล้วใบก็ถูกยกเลิก
  it('charges a day that falls due while the slots are held', async () => {
    const quote = await service.quote(
      { ...request, plan: 'DAILY' },
      new Date('2026-08-31T16:50:00Z'),
    );
    expect(quote.payNowAmount).toBe(1000);
    expect(quote.installments[0].coversDates).toEqual([
      '2026-09-01',
      '2026-09-30',
    ]);
  });

  it('rejects a request that breaks booking rules, listing each rule', async () => {
    const tooFar = { ...request, startDate: '2026-09-20' };
    await expect(
      service.quote({ ...tooFar, plan: 'FULL' }, now),
    ).rejects.toMatchObject({
      code: 'BOOKING_INVALID',
      details: ['START_TOO_FAR_AHEAD'],
    });
  });

  it('rejects the daily plan for a short-term booking', async () => {
    const oneDay = { ...request, endDate: '2026-09-01' };
    await expect(
      service.quote({ ...oneDay, plan: 'DAILY' }, now),
    ).rejects.toMatchObject({ code: 'PAYMENT_PLAN_NOT_ALLOWED' });
  });
});
