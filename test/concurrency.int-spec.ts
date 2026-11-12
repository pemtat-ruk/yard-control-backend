import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

// คำขอพร้อมกันกับ SQL Server จริง (ล็อกแถว UPDLOCK) — test e2e ใช้ Prisma จำลองซึ่งล็อกไม่ได้ จึงแยกไว้ที่นี่
// รัน: DATABASE_URL=<sqlserver ที่ seed แล้ว> npm run test:int
// ทิ้งข้อมูลไว้ในฐานข้อมูล: การจองทดสอบ 1 รายการ (ยังไม่ชำระ — QR หมดอายุแล้วระบบยกเลิกเอง); ผลตรวจถูกเลิกทำคืน
const PARALLEL = 6;
const CUSTOMER = { userType: 'GREEN_SHIRT', laborCardNo: 'LB9001', phone: '0800000002' };
const CUSTOMER_SERVICE = { userType: 'EMPLOYEE', employeeCode: 'CS001', password: 'ycs-demo-1234' };
const INSPECTOR = { userType: 'EMPLOYEE', employeeCode: 'YD001', password: 'ycs-demo-1234' };

const onSqlServer = (process.env.DATABASE_URL ?? '').startsWith('sqlserver');

describe.skipIf(!onSqlServer)('concurrent requests (SQL Server)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  async function signIn(body: object) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/auth/login').send(body).expect(200);
    return agent;
  }

  let booking: { bookingNo: string; slotId: number; serviceDate: string } | null = null;

  it('lets exactly one of many simultaneous bookings take the same slot and round', async () => {
    const customer = await signIn(CUSTOMER);
    const staff = await signIn(CUSTOMER_SERVICE);
    const me = (await customer.get('/api/v1/auth/me').expect(200)).body.data;
    const config = (await customer.get('/api/v1/rounds').expect(200)).body.data;
    // วันไกลสุดที่จองได้ รอบสุดท้าย: ไม่ชนการจองที่ใช้ทดสอบอื่น
    const date = new Date(Date.parse(config.today) + config.maxAdvanceDays * 86_400_000).toISOString().slice(0, 10);
    const round = config.rounds.length - 1;
    const window = { startDate: date, endDate: date, startRound: round, roundCount: 1 };
    const slots = (await customer.get('/api/v1/yard/availability').query(window).expect(200)).body.data;
    const free = slots.find((slot: { status: string; bookable: boolean }) => slot.status === 'AVAILABLE' && slot.bookable);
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
    for (const response of rejected) expect(response.body.error.code).toBe('BOOKING_SLOT_TAKEN');
    booking = { bookingNo: created[0].body.data.bookingNo, slotId: free.id, serviceDate: date };
  });

  it('records one inspection when "vehicle left" is pressed several times at once', async () => {
    expect(booking).not.toBeNull();
    if (!booking) return;
    const inspector = await signIn(INSPECTOR);
    const body = { slotId: booking.slotId, bookingId: booking.bookingNo, serviceDate: booking.serviceDate, result: 'VACATED' };
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, () => inspector.post('/api/v1/yard/inspections').send(body)),
    );
    for (const response of responses) expect(response.status).toBe(201);
    const ids = new Set(responses.map((response) => response.body.data.id));
    expect(ids.size).toBe(1);
    // เลิกทำครั้งเดียวแล้วไม่มีแถวค้าง (เดิมได้หลายแถว ลบได้แถวเดียว)
    await inspector.delete(`/api/v1/yard/inspections/${[...ids][0]}`).expect(204);
  });
});
