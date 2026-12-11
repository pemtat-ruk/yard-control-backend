import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { addDays, toDbDate } from '../src/common/service-date.js';
import {
  roundsPerDay,
  roundWindow,
} from '../src/modules/booking/domain/rounds.js';
import { LayoutService } from '../src/modules/layout/layout.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// คำขอพร้อมกันกับ SQL Server จริง (ล็อกแถว UPDLOCK) — test e2e ใช้ Prisma จำลองซึ่งล็อกไม่ได้ จึงแยกไว้ที่นี่
// รัน: DATABASE_URL=<sqlserver ที่ seed แล้ว> npm run test:int
// ทิ้งข้อมูลไว้ในฐานข้อมูล: การจองทดสอบ 1–2 รายการที่ยกเลิกแล้ว (รายการแรกย้ายไปรอบที่เพิ่งจบเพื่อทดสอบผลตรวจ) พร้อมงานตรวจ 1 งาน
const PARALLEL = 6;
const CUSTOMER = {
  userType: 'GREEN_SHIRT',
  laborCardNo: 'LB9001',
  phone: '0800000002',
};
const CUSTOMER_SERVICE = {
  userType: 'EMPLOYEE',
  employeeCode: 'CS001',
  password: 'ycs-demo-1234',
};
const INSPECTOR = {
  userType: 'EMPLOYEE',
  employeeCode: 'YD001',
  password: 'ycs-demo-1234',
};

const onSqlServer = (process.env.DATABASE_URL ?? '').startsWith('sqlserver');

describe.skipIf(!onSqlServer)('concurrent requests (SQL Server)', () => {
  let app: NestExpressApplication;
  let booking: { bookingNo: string } | null = null;
  // การใช้ช่องที่หมดเวลา และรอบปัจจุบันของช่องเดียวกัน (เตรียมโดย test กดรถออกพร้อมกัน)
  let overtime: {
    slotId: number;
    bookingId: string;
    serviceDate: string;
    currentRound: { date: string; index: number };
  } | null = null;
  const toCancel: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.get(PrismaService).bookingHeader.updateMany({
      where: { bookingNo: { in: toCancel } },
      data: { bookingStatus: 'C', paymentStatus: 'C' },
    });
    await app.close();
  });

  async function signIn(body: object) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/auth/login').send(body).expect(200);
    return agent;
  }

  it('lets exactly one of many simultaneous bookings take the same slot and round', async () => {
    const customer = await signIn(CUSTOMER);
    const staff = await signIn(CUSTOMER_SERVICE);
    const me = (await customer.get('/api/v1/auth/me').expect(200)).body.data;
    const config = (await customer.get('/api/v1/rounds').expect(200)).body.data;
    // วันไกลสุดที่จองได้ รอบสุดท้าย: ไม่ชนการจองที่ใช้ทดสอบอื่น
    const date = new Date(
      Date.parse(config.today) + config.maxAdvanceDays * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const round = config.rounds.length - 1;
    const window = {
      startDate: date,
      endDate: date,
      startRound: round,
      roundCount: 1,
    };
    const slots = (
      await customer.get('/api/v1/yard/availability').query(window).expect(200)
    ).body.data;
    const free = slots.find(
      (slot: { status: string; bookable: boolean }) =>
        slot.status === 'AVAILABLE' && slot.bookable,
    );
    expect(free).toBeDefined();

    const body = { ...window, slotIds: [free.id], plan: 'FULL' };
    // ครึ่งหนึ่งลูกค้ากดเอง อีกครึ่งฝ่ายบริการจองแทนลูกค้าคนเดียวกัน
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        index % 2 === 0
          ? customer.post('/api/v1/bookings').send(body)
          : staff.post('/api/v1/bookings').send({ ...body, customerId: me.id }),
      ),
    );

    const created = responses.filter((response) => response.status === 201);
    const rejected = responses.filter((response) => response.status === 409);
    expect(created).toHaveLength(1);
    expect(rejected).toHaveLength(PARALLEL - 1);
    for (const response of rejected)
      expect(response.body.error.code).toBe('BOOKING_SLOT_TAKEN');
    booking = { bookingNo: created[0].body.data.bookingNo };
    toCancel.push(booking.bookingNo);
  });

  it('records one inspection when "vehicle left" is pressed several times at once', async () => {
    expect(booking).not.toBeNull();
    if (!booking) return;
    const inspector = await signIn(INSPECTOR);
    const live = (await inspector.get('/api/v1/yard/live').expect(200)).body
      .data;
    const prisma = app.get(PrismaService);
    const catalog = await app.get(LayoutService).catalog();
    // บันทึกผลได้เฉพาะช่องที่หมดเวลา: ย้ายการจองไปรอบที่เพิ่งจบ ในช่องที่ว่างและไม่มีใครใช้รอบนั้น
    const now = new Date();
    const today = live.now.slice(0, 10);
    const rounds = [-1, 0, 1]
      .map((offset) => addDays(today, offset))
      .flatMap((date) => {
        const schedule = catalog.scheduleFor(date);
        return Array.from({ length: roundsPerDay(schedule) }, (_, index) => ({
          date,
          index,
          ...roundWindow(date, index, schedule),
        }));
      });
    const current = rounds.find(
      (round) => round.startsAt <= now && now < round.endsAt,
    );
    expect(current).toBeDefined();
    if (!current) return;
    const ended = rounds
      .filter((round) => round.endsAt <= now)
      .sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];
    const recent = await prisma.bookingDetail.findMany({
      where: {
        usageDate: {
          gte: toDbDate(addDays(today, -2)),
          lte: toDbDate(addDays(today, 1)),
        },
      },
      select: { parkingSlotId: true },
    });
    const used = new Set(recent.map((row) => Number(row.parkingSlotId)));
    const slot = live.slots.find(
      (item: { id: number; status: string }) =>
        item.status === 'AVAILABLE' && !used.has(item.id),
    );
    expect(slot).toBeDefined();
    const roundId = catalog.roundIdOf(ended.date, ended.index);
    expect(roundId).not.toBeNull();
    await prisma.$transaction([
      prisma.bookingHeader.update({
        where: { bookingNo: booking.bookingNo },
        data: { paymentStatus: 'P' },
      }),
      prisma.bookingDetail.updateMany({
        where: { bookingNo: booking.bookingNo },
        data: {
          usageDate: toDbDate(ended.date),
          parkingSlotId: slot.id,
          roundId: roundId as bigint,
        },
      }),
    ]);
    const use = {
      slotId: slot.id,
      bookingId: booking.bookingNo,
      serviceDate: ended.date,
    };
    overtime = { ...use, currentRound: current };
    const body = { ...use, result: 'VACATED' };
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        inspector.post('/api/v1/yard/inspections').send(body),
      ),
    );
    for (const response of responses) expect(response.status).toBe(201);
    const ids = new Set(responses.map((response) => response.body.data.id));
    expect(ids.size).toBe(1);
    // เลิกทำครั้งเดียวแล้วไม่มีแถวค้าง (เดิมได้หลายแถว ลบได้แถวเดียว)
    await inspector
      .delete(`/api/v1/yard/inspections/${[...ids][0]}`)
      .expect(204);
  });

  it('never lets a booking and "another vehicle is parked" both succeed', async () => {
    expect(overtime).not.toBeNull();
    if (!overtime) return;
    const { currentRound, ...use } = overtime;
    const customer = await signIn(CUSTOMER);
    const inspector = await signIn(INSPECTOR);
    const [booked, recorded] = await Promise.all([
      customer.post('/api/v1/bookings').send({
        startDate: currentRound.date,
        endDate: currentRound.date,
        startRound: currentRound.index,
        roundCount: 1,
        slotIds: [use.slotId],
        plan: 'FULL',
      }),
      inspector
        .post('/api/v1/yard/inspections')
        .send({ ...use, result: 'VACATED_TAKEN' }),
    ]);
    if (booked.status === 201) toCancel.push(booked.body.data.bookingNo);
    expect([booked.status, recorded.status].sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    if (booked.status === 201) {
      expect(recorded.body.error.code).toBe('SLOT_NOT_OVERTIME');
      return;
    }
    expect(booked.body.error.code).toBe('BOOKING_SLOT_OTHER_VEHICLE');
    // กดพร้อมกันหลายครั้งสำเร็จทุกครั้ง แล้วเลิกทำผลเดิมไม่ได้
    const cleared = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        inspector.post(`/api/v1/yard/slots/${use.slotId}/other-vehicle-left`),
      ),
    );
    for (const response of cleared) expect(response.status).toBe(204);
    const undo = await inspector
      .delete(`/api/v1/yard/inspections/${recorded.body.data.id}`)
      .expect(422);
    expect(undo.body.error.code).toBe('INSPECTION_UNDO_NOT_ALLOWED');
  });
});
