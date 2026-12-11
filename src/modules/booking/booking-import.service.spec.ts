import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { CrmClient, CrmCustomer } from '../crm/crm.client.js';
import type { EventsService } from '../events/events.service.js';
import {
  Catalog,
  LayoutIndex,
  type LayoutService,
  type RoundSet,
} from '../layout/layout.service.js';
import type { RoundsService } from '../rounds/rounds.service.js';
import { BookingImportService } from './booking-import.service.js';
import type { BookingService } from './booking.service.js';

const NOW = new Date('2026-11-30T10:00:00+07:00');
const USER = { id: 'CS001' } as AuthUser;
const LOT = 'อาคารจอด 5';

const LABOR_HEAD =
  'วันที่จอง,ลานจอด,ช่องจอด,รอบเวลา,หมายเลขบัตรแรงงาน,เบอร์โทรศัพท์';
const BUYER_HEAD = 'วันที่จอง,ลานจอด,เลขที่ช่อง,รอบเวลา,เบอร์โทรศัพท์';
const buyerLine = (date: string, time = '07.01 - 11.00') =>
  `${date},${LOT},12,${time},0800000001`;
const buyerFile = (...lines: string[]) => [BUYER_HEAD, ...lines].join('\n');

const FOUND: CrmCustomer = {
  crmId: '1',
  fullName: 'ทดสอบ หนึ่ง',
  registered: true,
};
// ลูกค้าที่มีในระบบแล้ว
const LOCAL_BUYER = {
  cusId: 'C00001',
  cusType: 'BUYER',
  firstName: 'ทดสอบ',
  lastName: 'หนึ่ง',
  telephone: '0800000001',
  laborCode: null,
  coatNo: null,
  isActive: true,
};

const roundSet = (
  effectiveFrom: string,
  firstHour: number,
  roundHours: number,
): RoundSet => ({
  roundNo: `R-${effectiveFrom}`,
  effectiveFrom,
  schedule: { firstHour, roundHours },
  roundIds: Array.from({ length: 24 / roundHours }, (_, at) => BigInt(at + 1)),
  createdAt: null,
});

function setup({
  roundSets = [roundSet('2026-01-01', 7, 4)],
  controls = [] as {
    slotStatusCode: string;
    startDateTime: Date;
    endDateTime: Date | null;
  }[],
  customers = [LOCAL_BUYER],
  otherVehicle = false,
} = {}) {
  const findCustomers = vi.fn<CrmClient['findCustomers']>((lookups) =>
    Promise.resolve(lookups.map(() => FOUND)),
  );
  const prisma = {
    cRMCustomer: { findMany: () => Promise.resolve(customers) },
    parkingSlot: {
      findMany: () =>
        Promise.resolve([
          {
            parkingSlotId: 12n,
            parkingId: 5n,
            slot: '12',
            parking: { parkingId: 5n, parkingName: LOT },
            controls: [],
          },
        ]),
    },
    parkingSlotControl: {
      // การปิดลานค้นด้วย reason ตรงๆ ส่วนการปิดทีละช่องค้นด้วยเลขช่อง
      findMany: ({ where }: { where: { parkingSlotId?: unknown } }) =>
        Promise.resolve(
          where.parkingSlotId
            ? controls.map((control) => ({
                ...control,
                parkingSlotId: 12n,
                slot: { parkingId: 5n },
              }))
            : [],
        ),
    },
    fine: { findMany: () => Promise.resolve([]) },
    bookingDetail: { findMany: () => Promise.resolve([]) },
    parkingInspection: {
      findMany: () =>
        Promise.resolve(
          otherVehicle
            ? [
                {
                  inspectedDateTime: NOW,
                  notificationDateTime: NOW,
                  trans: { parkingSlotId: 12n },
                },
              ]
            : [],
        ),
    },
  };
  const layout = {
    catalog: () =>
      Promise.resolve(
        new Catalog(
          roundSets,
          new Map([
            [
              5,
              [
                {
                  id: 1n,
                  lotId: 5,
                  effectiveFrom: '2026-01-01',
                  rate: 100,
                  createdAt: null,
                },
              ],
            ],
          ]),
        ),
      ),
    layoutIndex: () =>
      Promise.resolve(
        new LayoutIndex(
          new Map([
            [
              5,
              [
                {
                  effectiveFrom: '2026-01-01',
                  layoutJson: null,
                  slotIds: new Set([12]),
                },
              ],
            ],
          ]),
        ),
      ),
  };
  const service = new BookingImportService(
    prisma as unknown as PrismaService,
    layout as unknown as LayoutService,
    {} as AuditService,
    {} as RoundsService,
    {} as BookingService,
    {} as AuthService,
    { findCustomers } as unknown as CrmClient,
    {} as EventsService,
  );
  const preview = async (csv: string, now = NOW) =>
    (await service.preview(USER, csv, now)).rows;
  return { preview, findCustomers };
}

describe('import: every customer is checked with CRM again', () => {
  const file = buyerFile(buyerLine('2026-12-02'), buyerLine('2026-12-03'));

  it('passes a customer whom CRM knows as registered', async () => {
    const { preview, findCustomers } = setup();
    expect((await preview(file)).map((row) => row.errors)).toEqual([[]]);
    expect(findCustomers).toHaveBeenCalledWith([
      { userType: 'BUYER', phone: '0800000001', laborCardNo: undefined },
    ]);
  });

  it.each([
    ['not found', null, 'IMPORT_CUSTOMER_NOT_FOUND'],
    ['not registered', { ...FOUND, registered: false }, 'CRM_NOT_REGISTERED'],
  ])(
    'refuses a customer already in YCS when CRM says %s',
    async (_name, crm, error) => {
      const { preview, findCustomers } = setup();
      findCustomers.mockResolvedValue([crm]);
      expect((await preview(file))[0].errors).toEqual([error]);
    },
  );

  it('refuses the whole file when CRM is down, even if everyone is in YCS', async () => {
    const { preview, findCustomers } = setup();
    findCustomers.mockRejectedValue(new Error('CRM is down'));
    await expect(preview(file)).rejects.toThrow('CRM is down');
  });

  it('checks labor with both the phone and the card', async () => {
    const { preview, findCustomers } = setup({
      customers: [
        {
          ...LOCAL_BUYER,
          cusType: 'LABOR',
          laborCode: 'LB9001' as unknown as null,
        },
      ],
    });
    await preview(
      [LABOR_HEAD, `2026-12-02,${LOT},12,07.01 - 11.00,lb9001,0800000001`].join(
        '\n',
      ),
    );
    expect(findCustomers).toHaveBeenCalledWith([
      { userType: 'GREEN_SHIRT', phone: '0800000001', laborCardNo: 'LB9001' },
    ]);
  });

  it('checks the previous template with CRM too', async () => {
    const { preview, findCustomers } = setup();
    findCustomers.mockResolvedValue([null]);
    const [row] = await preview(
      `phone,start_date,end_date,start_time,rounds,lot,slots\n0800000001,2026-12-02,2026-12-03,07:01,1,${LOT},12`,
    );
    expect(row.errors).toEqual(['IMPORT_CUSTOMER_NOT_FOUND']);
  });
});

describe('import: another vehicle is parked in the slot', () => {
  // รอบละ 12 ชม. เวลา 23:30 — รอบถัดไปคือ 07:01–19:00 ของพรุ่งนี้
  const late = new Date('2026-11-30T23:30:00+07:00');
  const roundSets = [roundSet('2026-01-01', 7, 12)];
  const file = (time: string) =>
    buyerFile(buyerLine('2026-12-01', time), buyerLine('2026-12-02', time));

  it.each([
    [
      'refuses the next round',
      true,
      '07.01 - 19.00',
      ['BOOKING_SLOT_OTHER_VEHICLE'],
    ],
    ['accepts the round after it', true, '19.01 - 07.00', []],
    ['accepts the next round of an empty slot', false, '07.01 - 19.00', []],
  ])('%s', async (_name, otherVehicle, time, errors) => {
    const { preview } = setup({ roundSets, otherVehicle });
    const rows = await preview(file(time), late);
    expect(rows.map((row) => row.errors)).toEqual([errors]);
  });
});

describe('import: rounds and slots are checked on the booked day', () => {
  // ตั้งแต่ 3 ธ.ค. รอบแรกเริ่ม 11:01 — 07.01 - 11.00 กลายเป็นรอบสุดท้าย
  const changed = [roundSet('2026-01-01', 7, 4), roundSet('2026-12-03', 11, 4)];

  it('accepts a round that exists on every day, as one booking per schedule', async () => {
    const { preview } = setup({ roundSets: changed });
    const rows = await preview(
      buyerFile(
        buyerLine('2026-12-01', '11.01 - 15.00'),
        buyerLine('2026-12-02', '11.01 - 15.00'),
        buyerLine('2026-12-03', '11.01 - 15.00'),
      ),
    );
    expect(rows.map((row) => [row.lines, row.errors])).toEqual([
      [[2, 3], []],
      [[4], []],
    ]);
  });

  it('points to the day whose schedule no longer has the round', async () => {
    const { preview } = setup({
      roundSets: [roundSet('2026-01-01', 7, 4), roundSet('2026-12-03', 8, 4)],
    });
    const rows = await preview(
      buyerFile(buyerLine('2026-12-02'), buyerLine('2026-12-03')),
    );
    expect(rows.map((row) => [row.lines, row.errors])).toEqual([
      [[2], []],
      [[3], ['IMPORT_TIME_INVALID']],
    ]);
  });

  it('accepts one day on each side when the time itself changes', async () => {
    const { preview } = setup({
      roundSets: [roundSet('2026-01-01', 7, 4), roundSet('2026-12-03', 8, 4)],
    });
    const rows = await preview(
      buyerFile(
        buyerLine('2026-12-02'),
        buyerLine('2026-12-03', '08.01 - 12.00'),
      ),
    );
    expect(rows.map((row) => [row.lines, row.errors])).toEqual([
      [[2], []],
      [[3], []],
    ]);
  });

  it.each(['2026-12-02', '2026-12-03'])(
    'still refuses a real one-day booking on %s, next to a schedule change',
    async (date) => {
      const { preview } = setup({ roundSets: changed });
      const [row] = await preview(buyerFile(buyerLine(date, '11.01 - 15.00')));
      expect(row.errors).toEqual(['IMPORT_NOT_LONG_TERM']);
    },
  );

  it('counts the advance-booking limit from the first day of the series', async () => {
    const { preview } = setup({
      roundSets: [roundSet('2026-01-01', 7, 4), roundSet('2026-12-12', 11, 4)],
    });
    const days = Array.from({ length: 7 }, (_, at) =>
      buyerLine(`2026-12-${String(at + 6).padStart(2, '0')}`, '11.01 - 15.00'),
    );
    expect(
      (await preview(buyerFile(...days))).map((row) => row.errors),
    ).toEqual([[], []]);
  });

  it.each([
    ['closed only on a booked day', '2026-12-03T00:00', '2026-12-04T00:00', 1],
    ['closed now but open by then', '2026-11-29T00:00', '2026-12-01T00:00', 0],
    ['closed with no end', '2026-11-29T00:00', null, 1],
  ])('%s', async (_name, from, to, errors) => {
    const at = (text: string) => new Date(`${text}:00+07:00`);
    const { preview } = setup({
      controls: [
        {
          slotStatusCode: 'CLOSED',
          startDateTime: at(from),
          endDateTime: to === null ? null : at(to),
        },
      ],
    });
    const [row] = await preview(
      buyerFile(buyerLine('2026-12-02'), buyerLine('2026-12-03')),
    );
    expect(row.errors).toEqual(errors ? ['BOOKING_SLOT_NOT_BOOKABLE'] : []);
  });
});
