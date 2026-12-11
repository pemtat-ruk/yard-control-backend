import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import {
  addDays,
  fromDbDate,
  toDbDate,
  todayInBangkok,
} from '../../common/service-date.js';
import {
  SlotStatusTransService,
  type InspectionAction,
  type InspectionResult,
  type SlotUse,
} from '../inspection/slot-status-trans.service.js';
import {
  blockedByOtherVehicle,
  loadOtherVehicles,
} from '../inspection/other-vehicle.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { customerName } from '../auth/domain/customer.js';
import { hasPermission } from '../auth/domain/permissions.js';
import {
  expandRounds,
  listRounds,
  MAX_ADVANCE_DAYS,
  roundsPerDay,
  usageWindow,
  validateBookingRequest,
  type BookingRequest,
  type RoundSchedule,
} from '../booking/domain/rounds.js';
import { LayoutService, type LayoutIndex } from '../layout/layout.service.js';
import { RoundsService } from '../rounds/rounds.service.js';
import { freeSlotCount, type Occupancy } from './domain/availability.js';
import { checkInspectionUndo } from './domain/inspection-undo.js';
import {
  checkLayout,
  parseStoredLayout,
  type LayoutProblem,
} from './domain/layout-input.js';
import { layoutOf } from './domain/lot-layouts.js';
import type { LotLayout } from './domain/lot-layout.js';
import {
  otherVehicleBlock,
  overlaps,
  requestWindows,
} from './domain/other-vehicle.js';
import {
  compareSlotLabels,
  dbSlotLabel,
  slotLabel,
  SLOT_LABEL_SEPARATOR,
  SLOT_WITH_LOT,
} from './domain/slot-label.js';
import { EventsService } from '../events/events.service.js';
import { createNotificationsOnce } from '../notification/notification-log.js';
import {
  isBookableBy,
  resolveStatus,
  visibleStatus,
  type SlotBaseStatus,
  type SlotStatus,
  type SlotViewer,
} from './domain/slot-status.js';
import { usagePhase } from './domain/usage.js';
import { isConfirmed } from '../booking/domain/booking-status.js';
import type {
  CreateLotDto,
  CreateSlotDto,
  RecordInspectionDto,
  UpdateLotDto,
  UpdateLotLayoutDto,
  UpdateSlotStatusDto,
} from './dto/yard.dto.js';
import {
  ACTIVE_LOT,
  closedLotIds,
  HOLDING_BOOKING,
  LOT_CLOSED_REASON,
  SLOT_OWN_CONTROL,
  loadActiveSlots,
  loadBookingUsages,
  loadOccupancies,
  lockSlot,
  lotFromDb,
  controlInEffect,
  NOT_DELETED_SLOT,
  slotsOnDates,
  type SlotRow,
} from './yard-store.js';

export type SlotView = {
  id: number;
  lot: string;
  code: string;
  status: SlotStatus;
  bookable: boolean;
};

// รายละเอียดการใช้งานของช่อง — ส่งให้เฉพาะพนักงาน ไม่ส่งให้ผู้ขอใช้บริการ
export type SlotUsage = {
  bookingId: string; // BookingNo
  bookingNo: string;
  customerId: string; // CusId
  customerName: string;
  serviceDate: string;
  startsAt: string;
  endsAt: string;
  // ชำระงวดแรกแล้ว — false = จองรอบนี้แล้วยังไม่ชำระ (ช่องยังถือไว้ระหว่างรอ QR แต่ผู้ตรวจต้องรู้ว่ายังไม่ควรให้เริ่มงาน)
  paid: boolean;
  // ค่าปรับที่บันทึกแล้วหลังหมดเวลาของการใช้งานนี้ (กันปรับซ้ำ และให้รู้ว่ารอชำระหรือชำระแล้ว)
  fine: { id: number; amount: number; paid: boolean } | null;
};

// มีรถคันอื่นจอดในช่อง (รถของผู้จองออกไปแล้ว)
export type OtherVehicle = {
  since: string; // เวลาที่ผู้ตรวจบันทึก
  // การจองที่กำลังใช้หรือใช้รอบถัดไป เรียงตามเวลา — เข้าจอดไม่ได้ถ้ารถยังไม่ออก ระบบไม่ยกเลิกหรือย้ายให้
  bookings: SlotUsage[];
};

export type LiveSlotView = SlotView & {
  usage?: SlotUsage;
  otherVehicle?: OtherVehicle;
};

// การใช้ช่อง ณ เวลานี้ ต่อช่อง
type CurrentUses = {
  active: Map<number, SlotUsage>;
  overtime: Map<number, SlotUsage>; // ครั้งล่าสุดที่หมดเวลา และยังไม่บันทึกว่ารถออก
  coming: Map<number, SlotUsage[]>; // กำลังใช้และจะใช้ เรียงตามเวลาเริ่ม
};

// จำนวนช่องที่ยังจองได้ สำหรับปุ่มรอบและปุ่มวันในหน้าจอง — null = คำขอนั้นจองไม่ได้ตามกติกา (เช่น รอบที่จบไปแล้ว)
export type AvailabilitySummary = {
  total: number; // ช่องที่เปิดให้ผู้ดูคนนี้จอง (ไม่นับที่ถูกจองแล้ว)
  rounds: { index: number; available: number | null }[]; // ช่วงวันเดิม เปลี่ยนเฉพาะรอบเริ่ม
  days: { date: string; available: number | null }[]; // วันที่จองล่วงหน้าได้ รอบเดิม จองวันเดียว
};
export type LiveYard = { now: string; slots: LiveSlotView[] };

export type LayoutLot = LotInfo & {
  id: number;
  // วันเริ่มใช้ของผังที่แสดง (เวอร์ชันที่มีผลในวันที่ขอ)
  effectiveFrom: string | null;
  slots: {
    id: number;
    code: string;
    baseStatus: SlotBaseStatus;
  }[];
};

// ลานจอดสำหรับวาดผัง: ชื่อ และผังของลาน (null = เรียงช่องแถวละ 6 แบบตั้งต้น)
export type LotInfo = {
  id: number; // ParkingID — ช่อง "ID ลานจอด" ของแบบฟอร์มนำเข้า
  code: string;
  name: string;
  isOpen: boolean;
  layout: LotLayout | null;
  // ผังที่ตั้งไว้ล่วงหน้า (หลังวันนี้) — หน้าจองวาดผังของวันที่เลือก
  upcoming: { effectiveFrom: string; layout: LotLayout | null }[];
};

// ตารางช่อง × รอบของวันเดียว (แบบไฟล์ Excel ที่ฝ่ายบริการลูกค้าใช้อยู่): ใครใช้ช่องไหนรอบไหน
export type DayBoardCell = {
  bookingId: string;
  bookingNo: string;
  customerName: string;
  paid: boolean;
} | null;
export type DayBoard = {
  date: string;
  rounds: { index: number; label: string }[];
  slots: {
    id: number;
    lot: string;
    code: string;
    baseStatus: SlotBaseStatus;
    cells: DayBoardCell[]; // ตามลำดับรอบ
  }[];
};

// บล็อกการใช้งานของวันก่อนหน้ายังอาจค้างสถานะหมดเวลาอยู่ จึงย้อนดูการจองถึง 2 วันบริการ
const LIVE_LOOKBACK_DAYS = 2;

// ผลตรวจหน้าจอ → ผลและการดำเนินการใน ParkingInspection (null = ยังไม่ดำเนินการ งานยังรอ)
const INSPECTION_OUTCOME: Record<
  RecordInspectionDto['result'],
  { result: InspectionResult; action: InspectionAction | null }
> = {
  VACATED: { result: 'AVAILABLE', action: 'NO_ACTION' },
  VACATED_TAKEN: { result: 'OCCUPIED', action: 'NO_ACTION' },
  WARNING: { result: 'OVERTIME', action: 'WARNING' },
  STILL_PARKED: { result: 'OVERTIME', action: null },
};

export function viewerOf(user: AuthUser): SlotViewer {
  // ผู้ที่จองแทนได้มาก่อน: IT มีทั้งสองสิทธิ์ ต้องเลือกช่องสงวนสิทธิ์ได้เหมือนตอนบันทึกการจอง
  if (hasPermission(user, 'BOOKING_CREATE_ON_BEHALF'))
    return 'CUSTOMER_SERVICE';
  if (hasPermission(user, 'SLOT_INSPECT')) return 'INSPECTOR';
  return user.type === 'EMPLOYEE' ? 'STAFF' : 'CUSTOMER';
}

function notFound(message: string): ApiException {
  return new ApiException(HttpStatus.NOT_FOUND, 'RECORD_NOT_FOUND', message);
}

// details = เลขช่องที่ซ้ำ (หน้าจัดผังเพิ่มได้หลายช่องพร้อมกัน จึงต้องบอกว่าช่องไหน)
function slotTaken(code: string): ApiException {
  return new ApiException(
    HttpStatus.CONFLICT,
    'SLOT_CODE_TAKEN',
    'This slot code already exists in the lot',
    [code],
  );
}

function layoutError(problem: LayoutProblem): ApiException {
  switch (problem.kind) {
    case 'UNKNOWN_SLOT':
      return new ApiException(
        HttpStatus.BAD_REQUEST,
        'LAYOUT_UNKNOWN_SLOT',
        'The layout has a slot the lot does not have',
        [problem.slot],
      );
    case 'DUPLICATE_SLOT':
      return new ApiException(
        HttpStatus.BAD_REQUEST,
        'LAYOUT_DUPLICATE_SLOT',
        'The layout places the same slot twice',
        [problem.slot],
      );
    case 'SLOT_TAKEN':
      return slotTaken(problem.slot);
    case 'INVALID':
      return new ApiException(
        HttpStatus.BAD_REQUEST,
        'LAYOUT_INVALID',
        'The layout is not in the expected shape',
      );
  }
}

@Injectable()
export class YardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rounds: RoundsService,
    private readonly layout: LayoutService,
    private readonly slotStatus: SlotStatusTransService,
    private readonly events: EventsService,
  ) {}

  private async perDay(): Promise<(serviceDate: string) => number> {
    const scheduleFor = await this.rounds.resolver();
    return (serviceDate) => roundsPerDay(scheduleFor(serviceDate));
  }

  // ผังของลานในวันนั้น (LayoutJson ของเวอร์ชันที่มีผล) และผังที่ตั้งไว้หลังจากนั้น
  private async findLots(index: LayoutIndex, date: string) {
    const [lots, closed] = await Promise.all([
      this.prisma.parking.findMany({
        where: ACTIVE_LOT,
        select: { parkingId: true, parkingName: true },
      }),
      closedLotIds(this.prisma),
    ]);
    return lots
      .map((parking) => {
        const lot = lotFromDb(parking, closed);
        // ไม่เคยแก้ผัง = ผังตั้งต้นของลานจริง
        const drawing = (json: string | null) =>
          parseStoredLayout(json) ?? layoutOf(lot.code);
        return {
          ...lot,
          layout: drawing(index.layoutJsonOn(lot.id, date)),
          upcoming: index.upcoming(lot.id, date).map((version) => ({
            effectiveFrom: version.effectiveFrom,
            layout: drawing(version.layoutJson),
          })),
        };
      })
      .sort((a, b) => a.id - b.id);
  }

  async getLots(): Promise<LotInfo[]> {
    const index = await this.layout.layoutIndex();
    return (await this.findLots(index, todayInBangkok())).map((lot) => ({
      id: lot.id,
      code: lot.code,
      name: lot.name,
      isOpen: lot.isOpen,
      layout: lot.layout,
      upcoming: lot.upcoming,
    }));
  }

  // ช่องที่ยังไม่ถูกลบ และอยู่ในผังของทุกวันที่ระบุ
  private async slotsOn(dates: string[]): Promise<SlotRow[]> {
    const [slots, index] = await Promise.all([
      loadActiveSlots(this.prisma),
      this.layout.layoutIndex(),
    ]);
    return slotsOnDates(slots, index, dates);
  }

  // ช่องจอดทั้งหมดพร้อมสถานะ ณ ช่วงเวลาที่จะจอง (ทุกวันในช่วง ใช้ช่วงเวลาเดียวกับวันแรก)
  async getAvailability(
    user: AuthUser,
    request: BookingRequest,
  ): Promise<SlotView[]> {
    const scheduleFor = await this.rounds.resolver();
    const ruleErrors = validateBookingRequest(
      request,
      todayInBangkok(),
      scheduleFor,
    );
    if (ruleErrors.length > 0) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BOOKING_INVALID',
        'Booking request breaks booking rules',
        ruleErrors,
      );
    }
    const viewer = viewerOf(user);
    const schedule = scheduleFor(request.startDate);
    const [takenSlotIds, blockedSlotIds] = await Promise.all([
      this.findTakenSlotIds(request, schedule),
      blockedByOtherVehicle(
        this.prisma,
        requestWindows(request, schedule),
        new Date(),
        scheduleFor,
      ),
    ]);
    // ช่องต้องอยู่ในผังทุกวันที่จอง (ผังที่ตั้งล่วงหน้าอาจเพิ่ม/เอาช่องออก)
    const slots = await this.slotsOn([
      ...new Set(expandRounds(request, schedule).map((key) => key.serviceDate)),
    ]);

    return slots.map((slot) => {
      const status = resolveStatus({
        baseStatus: slot.baseStatus,
        lotOpen: slot.lot.isOpen,
        occupied: takenSlotIds.has(slot.id) || blockedSlotIds.has(slot.id),
        overtime: false,
      });
      return {
        id: slot.id,
        lot: slot.lot.code,
        code: slot.code,
        status: visibleStatus(status, viewer),
        bookable: isBookableBy(status, viewer),
      };
    });
  }

  async getDayBoard(date: string): Promise<DayBoard> {
    const schedule = (await this.rounds.resolver())(date);
    const rounds = listRounds(schedule);
    const [slots, details] = await Promise.all([
      this.slotsOn([date]),
      this.prisma.bookingDetail.findMany({
        where: { usageDate: toDbDate(date), booking: HOLDING_BOOKING },
        select: {
          bookingNo: true,
          round: { select: { roundSequence: true } },
          parkingSlotId: true,
          booking: {
            select: {
              bookingStatus: true,
              paymentStatus: true,
              bookingChannel: true,
              customer: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
    ]);
    const cellAt = new Map(
      details.map((row) => [
        `${row.parkingSlotId}:${row.round.roundSequence - 1}`,
        {
          bookingId: row.bookingNo,
          bookingNo: row.bookingNo,
          customerName: customerName(row.booking.customer),
          paid: isConfirmed(row.booking),
        },
      ]),
    );
    return {
      date,
      rounds,
      slots: slots.map((slot) => ({
        id: slot.id,
        lot: slot.lot.code,
        code: slot.code,
        baseStatus: slot.lot.isOpen ? slot.baseStatus : 'CLOSED',
        cells: rounds.map(
          (round) => cellAt.get(`${slot.id}:${round.index}`) ?? null,
        ),
      })),
    };
  }

  // สรุปความว่างของทุกรอบเริ่ม (ช่วงวันเดิม) และทุกวันที่จองล่วงหน้าได้ (รอบเดิม) — ดึงการจองครั้งเดียวแล้วนับในหน่วยความจำ
  async getAvailabilitySummary(
    user: AuthUser,
    request: BookingRequest,
    now: Date = new Date(),
  ): Promise<AvailabilitySummary> {
    const today = todayInBangkok(now);
    const viewer = viewerOf(user);
    const scheduleFor = await this.rounds.resolver();
    const [slots, index, otherVehicles] = await Promise.all([
      loadActiveSlots(this.prisma),
      this.layout.layoutIndex(),
      loadOtherVehicles(this.prisma),
    ]);
    const block = otherVehicleBlock(now, scheduleFor);
    const bookable = slots.filter((slot) =>
      isBookableBy(
        resolveStatus({
          baseStatus: slot.baseStatus,
          lotOpen: slot.lot.isOpen,
          occupied: false,
          overtime: false,
        }),
        viewer,
      ),
    );
    // ช่องที่จองได้ของคำขอหนึ่ง = ช่องที่อยู่ในผังทุกวันของคำขอนั้น และไม่มีรถคันอื่นจอดในช่วงที่ขอ
    const bookableFor = (candidate: BookingRequest) => {
      const schedule = scheduleFor(candidate.startDate);
      const dates = [
        ...new Set(
          expandRounds(candidate, schedule).map((key) => key.serviceDate),
        ),
      ];
      const blocked = requestWindows(candidate, schedule).some((window) =>
        overlaps(window, block),
      );
      return slotsOnDates(bookable, index, dates)
        .map((slot) => slot.id)
        .filter((id) => !blocked || !otherVehicles.has(id));
    };

    const roundRequests = Array.from(
      { length: roundsPerDay(scheduleFor(request.startDate)) },
      (_, index) => ({ ...request, startRound: index }),
    );
    const dayRequests = Array.from(
      { length: MAX_ADVANCE_DAYS + 1 },
      (_, offset) => {
        const date = addDays(today, offset);
        return {
          startDate: date,
          endDate: date,
          startRound: request.startRound,
          roundCount: request.roundCount,
        };
      },
    );
    const isValid = (candidate: BookingRequest) =>
      validateBookingRequest(candidate, today, scheduleFor, now).length === 0;
    const dates = [...roundRequests, ...dayRequests]
      .filter(isValid)
      .flatMap((candidate) =>
        expandRounds(candidate, scheduleFor(candidate.startDate)),
      )
      .map((key) => key.serviceDate)
      .sort();
    const occupancies: Occupancy[] =
      dates.length === 0
        ? []
        : await loadOccupancies(this.prisma, {
            from: dates[0],
            to: dates[dates.length - 1],
          });
    const count = (candidate: BookingRequest) =>
      isValid(candidate)
        ? freeSlotCount(
            bookableFor(candidate),
            occupancies,
            candidate,
            scheduleFor(candidate.startDate),
          )
        : null;

    return {
      total: slotsOnDates(bookable, index, [request.startDate]).length,
      rounds: roundRequests.map((candidate) => ({
        index: candidate.startRound,
        available: count(candidate),
      })),
      days: dayRequests.map((candidate) => ({
        date: candidate.startDate,
        available: count(candidate),
      })),
    };
  }

  private async findTakenSlotIds(
    request: BookingRequest,
    schedule: Parameters<typeof expandRounds>[1],
  ): Promise<Set<number>> {
    const keys = expandRounds(request, schedule);
    const wanted = new Set(
      keys.map((key) => `${key.serviceDate}:${key.roundIndex}`),
    );
    const dates = keys.map((key) => key.serviceDate).sort();
    // ดึงเป็นช่วงวันแล้วกรองในหน่วยความจำ เพราะการจองระยะยาวไม่จำกัดจำนวนวัน
    const occupancies = await loadOccupancies(
      this.prisma,
      { from: dates[0], to: dates[dates.length - 1] },
      { roundIndexes: [...new Set(keys.map((key) => key.roundIndex))] },
    );
    return new Set(
      occupancies
        .filter((row) => wanted.has(`${row.serviceDate}:${row.roundIndex}`))
        .map((row) => row.slotId),
    );
  }

  // สถานะ ณ เวลานี้ของทุกช่อง รวมช่องที่หมดเวลาแล้ว (ข้อ 4, 5)
  async getLive(user: AuthUser, now: Date = new Date()): Promise<LiveYard> {
    const viewer = viewerOf(user);
    const scheduleFor = await this.rounds.resolver();
    const [slots, { active, overtime, coming }, otherVehicles] =
      await Promise.all([
        this.slotsOn([todayInBangkok(now)]),
        this.currentUses(this.prisma, now, scheduleFor),
        loadOtherVehicles(this.prisma),
      ]);
    const block = otherVehicleBlock(now, scheduleFor);

    // ใครใช้ช่องไหนเป็นข้อมูลลูกค้า: เห็นได้เฉพาะผู้ตรวจและผู้ที่ดูรายการจองหรือตารางการจองได้
    const canSeeUsage = hasPermission(
      user,
      'SLOT_INSPECT',
      'BOOKING_VIEW',
      'BOOKING_SCHEDULE_VIEW',
    );
    if (canSeeUsage) await this.attachFines(overtime);
    return {
      now: now.toISOString(),
      slots: slots.map((slot) => {
        const parkedSince = otherVehicles.get(slot.id);
        const status = resolveStatus({
          baseStatus: slot.baseStatus,
          lotOpen: slot.lot.isOpen,
          occupied: active.has(slot.id) || parkedSince !== undefined,
          overtime: overtime.has(slot.id),
        });
        const view: LiveSlotView = {
          id: slot.id,
          lot: slot.lot.code,
          code: slot.code,
          status: visibleStatus(status, viewer),
          bookable: isBookableBy(status, viewer),
        };
        if (!canSeeUsage) return view;
        if (parkedSince === undefined)
          return {
            ...view,
            usage: active.get(slot.id) ?? overtime.get(slot.id),
          };
        return {
          ...view,
          // ช่องหมดเวลาที่ซ่อนอยู่จะแสดงหลังรถคันอื่นออก (ตอนนี้ปรับหรือบันทึกผลไม่ได้)
          usage: active.get(slot.id),
          otherVehicle: {
            since: parkedSince.toISOString(),
            bookings: (coming.get(slot.id) ?? []).filter(
              (usage) => new Date(usage.startsAt) < block.endsAt,
            ),
          },
        };
      }),
    };
  }

  // การใช้ช่อง ณ เวลานี้ (ทุกช่อง หรือช่องเดียว) — ผังสดและการบันทึกผลตรวจใช้กติกาเดียวกัน
  private async currentUses(
    client: PrismaService | Prisma.TransactionClient,
    now: Date,
    scheduleFor: (serviceDate: string) => RoundSchedule,
    slotId?: number,
  ): Promise<CurrentUses> {
    const today = todayInBangkok(now);
    const since = addDays(today, -LIVE_LOOKBACK_DAYS);
    const [bookings, vacated] = await Promise.all([
      loadBookingUsages(
        client,
        // ถึงพรุ่งนี้: รอบถัดไปอาจเป็นของวันบริการถัดไป
        { from: since, to: addDays(today, 1) },
        (date) => roundsPerDay(scheduleFor(date)),
        slotId === undefined
          ? {}
          : { details: { some: { parkingSlotId: slotId } } },
      ),
      this.slotStatus.vacatedSince(toDbDate(since), client),
    ]);
    const vacatedKeys = new Set(
      vacated.map((use) => `${use.slotId}:${use.bookingNo}:${use.serviceDate}`),
    );

    const active = new Map<number, SlotUsage>();
    const coming = new Map<number, SlotUsage[]>();
    // ครั้งล่าสุดที่จบแล้ว รวมที่รถออกแล้ว: รถคันล่าสุดออกไป = การหมดเวลาครั้งก่อนหน้าจบไปด้วย
    const ended = new Map<number, { usage: SlotUsage; overtime: boolean }>();
    for (const booking of bookings) {
      for (const serviceDate of booking.dates) {
        const window = usageWindow(
          serviceDate,
          booking.startRound,
          booking.roundCount,
          scheduleFor(serviceDate),
        );
        for (const slotId of booking.slotIds) {
          const isVacated = vacatedKeys.has(
            `${slotId}:${booking.bookingNo}:${serviceDate}`,
          );
          const phase = usagePhase(window, now, isVacated);
          const usage: SlotUsage = {
            bookingId: booking.bookingNo,
            bookingNo: booking.bookingNo,
            customerId: booking.customerId,
            customerName: booking.customerName,
            serviceDate,
            startsAt: window.startsAt.toISOString(),
            endsAt: window.endsAt.toISOString(),
            paid: booking.paid,
            fine: null,
          };
          if (phase === 'ACTIVE') active.set(slotId, usage);
          if (phase === 'ACTIVE' || phase === 'UPCOMING')
            coming.set(slotId, [...(coming.get(slotId) ?? []), usage]);
          const latest = ended.get(slotId);
          if (
            window.endsAt <= now &&
            booking.paid &&
            (!latest || latest.usage.endsAt < usage.endsAt)
          ) {
            ended.set(slotId, { usage, overtime: phase === 'OVERTIME' });
          }
        }
      }
    }
    for (const usages of coming.values())
      usages.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return {
      active,
      coming,
      overtime: new Map(
        [...ended].flatMap(([id, last]) =>
          last.overtime ? [[id, last.usage] as const] : [],
        ),
      ),
    };
  }

  // ค่าปรับของช่องที่หมดเวลา: ออกให้ผู้จองคนเดิม ที่ช่องเดิม หลังเวลาที่หมด (ล่าสุดก่อน)
  private async attachFines(overtime: Map<number, SlotUsage>): Promise<void> {
    if (overtime.size === 0) return;
    const usages = [...overtime.values()];
    const earliestEnd = usages.map((usage) => usage.endsAt).sort()[0];
    const fines = await this.prisma.fine.findMany({
      where: {
        detail: { parkingSlotId: { in: [...overtime.keys()] } },
        createdDate: { gte: new Date(earliestEnd) },
      },
      include: {
        booking: { select: { bookingCusId: true } },
        detail: { select: { parkingSlotId: true } },
      },
      orderBy: { createdDate: 'desc' },
    });
    for (const [slotId, usage] of overtime) {
      const fine = fines.find(
        (item) =>
          Number(item.detail.parkingSlotId) === slotId &&
          item.booking?.bookingCusId === usage.customerId &&
          item.createdDate.toISOString() >= usage.endsAt,
      );
      usage.fine = fine
        ? {
            id: Number(fine.id),
            amount: Number(fine.amount),
            paid: fine.paymentStatus === 'P',
          }
        : null;
    }
  }

  // [เรา] ผลตรวจหน้างาน — คืน id ของผลตรวจ ให้หน้าจอเลิกทำได้ (ดู undoInspection)
  async recordInspection(
    user: AuthUser,
    dto: RecordInspectionDto,
  ): Promise<{ id: number }> {
    const note = dto.note?.trim() ?? '';
    // แจ้งเตือนต้องบอกเหตุผล (Data Dictionary: เลือกแจ้งเตือน ระบบต้องบังคับใส่หมายเหตุ)
    if (dto.result === 'WARNING' && note === '') {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INSPECTION_NOTE_REQUIRED',
        'A note is required when warning the customer',
      );
    }
    const used = await this.prisma.bookingDetail.count({
      where: {
        bookingNo: dto.bookingId,
        parkingSlotId: dto.slotId,
      },
    });
    if (used === 0) throw notFound('This booking does not use this slot');
    const scheduleFor = await this.rounds.resolver();
    // ผลตรวจเก็บในงานตรวจหน้างาน (ParkingInspection) 1 งานต่อการใช้ช่อง 1 ครั้ง
    // ล็อกแถวช่องก่อน คำขอพร้อมกันของช่องเดียวกันจึงเข้าคิว ไม่สร้างงานตรวจซ้ำ (การจองช่องนี้ก็ล็อกแถวเดียวกัน)
    let warned: string | null = null;
    const result = await this.prisma.$transaction(async (tx) => {
      await lockSlot(tx, dto.slotId);
      const now = new Date();
      const outcome = INSPECTION_OUTCOME[dto.result];
      const use = {
        bookingNo: dto.bookingId,
        slotId: dto.slotId,
        serviceDate: dto.serviceDate,
      };
      // บันทึกว่ารถออกไปแล้ว: กดผลเดิมซ้ำได้ผลตรวจเดิมโดยไม่เปลี่ยนอะไร ผลอื่นบันทึกทับไม่ได้
      const vacated = await this.slotStatus.vacatedResult(tx, use);
      if (vacated?.result === outcome.result) return { id: Number(vacated.id) };
      if (vacated) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'INSPECTION_ALREADY_VACATED',
          'This vehicle was already recorded as gone',
        );
      }
      await this.assertOvertime(tx, use, now, scheduleFor);
      const inspectionId = await this.slotStatus.recordResult(
        tx,
        use,
        outcome.result,
        outcome.action,
        user.id,
        now,
        { remark: note || undefined },
      );
      if (inspectionId === null)
        throw notFound('This booking does not use this slot on that day');
      if (dto.result === 'WARNING') warned = await this.warnCustomer(tx, use, note, now);
      return { id: Number(inspectionId) };
    });
    if (warned) this.events.notificationsCreated([warned]);
    return result;
  }

  // ผู้ตรวจเลือก "แจ้งเตือน": ส่งถึงผู้จองให้ย้ายรถก่อนโดนปรับ (พร้อมหมายเหตุของผู้ตรวจ)
  // บันทึกซ้ำของการใช้ช่องเดิมแจ้งครั้งเดียว — คืนรหัสลูกค้าเมื่อสร้างแจ้งเตือนใหม่
  private async warnCustomer(
    tx: Prisma.TransactionClient,
    use: { bookingNo: string; slotId: number; serviceDate: string },
    note: string,
    now: Date,
  ): Promise<string | null> {
    const detail = await tx.bookingDetail.findFirst({
      where: {
        bookingNo: use.bookingNo,
        parkingSlotId: use.slotId,
        usageDate: toDbDate(use.serviceDate),
      },
      select: {
        bookingDetailId: true,
        booking: { select: { bookingCusId: true } },
        slot: { select: SLOT_WITH_LOT },
      },
    });
    const customer = detail?.booking?.bookingCusId;
    if (!detail || !customer) return null;
    const created = await createNotificationsOnce(
      tx,
      [
        {
          recipientType: 'CUSTOMER',
          recipientCode: customer,
          type: 'OVERTIME_WARNING',
          message: `${use.bookingNo} · ${dbSlotLabel(detail.slot)} · ${note}`,
          transId: use.bookingNo,
          transDetailId: detail.bookingDetailId,
        },
      ],
      now,
    );
    return created.length > 0 ? customer : null;
  }

  // บันทึกผลได้เฉพาะช่องที่เป็นสีเหลืองเพราะการใช้ครั้งนี้ (Screen Design หน้า 15–16)
  // ยังไม่หมดเวลา มีคนจองรอบนี้แล้ว หรือมีรถคันอื่นจอดอยู่ = ช่องเป็นสีแดง บันทึกไม่ได้
  private async assertOvertime(
    tx: Prisma.TransactionClient,
    use: SlotUse,
    now: Date,
    scheduleFor: (serviceDate: string) => RoundSchedule,
  ): Promise<void> {
    const { slotId } = use;
    const uses = await this.currentUses(tx, now, scheduleFor, slotId);
    const otherVehicles = await loadOtherVehicles(tx, [slotId]);
    const current = uses.overtime.get(slotId);
    if (
      current?.bookingNo !== use.bookingNo ||
      current.serviceDate !== use.serviceDate ||
      uses.active.has(slotId) ||
      otherVehicles.has(slotId)
    ) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'SLOT_NOT_OVERTIME',
        'Results can be recorded only while the slot is overtime',
      );
    }
  }

  // รถคันอื่นที่จอดแทนออกไปแล้ว: ช่องกลับเป็นสถานะตามการจองและการเปิด/ปิดช่อง — กดซ้ำได้ ไม่มีอะไรเปลี่ยน
  async recordOtherVehicleLeft(user: AuthUser, slotId: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockSlot(tx, slotId);
      const slot = await tx.parkingSlot.findUnique({
        where: { parkingSlotId: slotId },
        select: { slot: true, parking: { select: { parkingName: true } } },
      });
      if (!slot) throw notFound('Slot not found');
      const cleared = await this.slotStatus.clearOtherVehicle(
        tx,
        slotId,
        user.id,
        new Date(),
      );
      if (cleared === 0) return;
      await this.audit.record(
        {
          actor: user.id,
          action: 'OTHER_VEHICLE_LEFT',
          entity: 'parking_slot',
          entityId: slotId,
          detail: { label: slotLabel(slot.parking.parkingName, slot.slot) },
        },
        tx,
      );
    });
  }

  // เลิกทำผลตรวจที่เพิ่งบันทึก: ช่องกลับเป็นหมดเวลาตามเดิม
  async undoInspection(
    user: AuthUser,
    id: number,
    now: Date = new Date(),
  ): Promise<void> {
    const found = await this.prisma.parkingInspection.findUnique({
      where: { id: BigInt(id) },
      select: { trans: { select: { parkingSlotId: true } } },
    });
    if (!found) throw notFound('Inspection not found');
    // งานตรวจกลับเป็นรอตรวจ สถานะช่องกลับเป็นหมดเวลา — ทำพร้อมกันใน transaction เดียว
    // ล็อกช่องแล้วอ่านใหม่: อีกคนอาจเพิ่งบันทึกว่ารถคันอื่นออกไปแล้ว
    const inspection = await this.prisma.$transaction(async (tx) => {
      await lockSlot(tx, Number(found.trans.parkingSlotId));
      const current = await tx.parkingInspection.findUniqueOrThrow({
        where: { id: BigInt(id) },
        include: {
          trans: {
            select: {
              parkingSlotId: true,
              status: { select: { statusCode: true } },
              detail: { select: { bookingNo: true } },
            },
          },
        },
      });
      const error = checkInspectionUndo(
        {
          ...current,
          otherVehicleLeft:
            current.inspectionResult === 'OCCUPIED' &&
            current.trans.status.statusCode !== 'OCCUPIED',
        },
        user.id,
        now,
      );
      if (error) {
        throw new ApiException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          error,
          error === 'INSPECTION_UNDO_EXPIRED'
            ? 'Too late to undo this result'
            : 'This result cannot be undone, or someone else recorded it',
        );
      }
      await this.slotStatus.reopen(tx, current, user.id, now);
      return current;
    });
    await this.audit.record({
      actor: user.id,
      action: 'INSPECTION_UNDO',
      entity: 'parking_inspection',
      entityId: id,
      detail: {
        slotId: Number(inspection.trans.parkingSlotId),
        bookingNo: inspection.trans.detail.bookingNo,
      },
    });
  }

  // ───────── จัดการผัง (ฝ่าย IT) ─────────

  // ผังและช่องของเวอร์ชันที่มีผลในวันนั้น (ไม่ส่ง = วันนี้) พร้อมผังที่ตั้งไว้หลังจากนั้น
  async getLayout(date: string = todayInBangkok()): Promise<LayoutLot[]> {
    const index = await this.layout.layoutIndex();
    const [lots, allSlots] = await Promise.all([
      this.findLots(index, date),
      loadActiveSlots(this.prisma),
    ]);
    const slots = slotsOnDates(allSlots, index, [date]);
    const versions = await this.prisma.parkingLayoutVersion.findMany({
      where: { isActive: true, effectiveDate: { lte: toDbDate(date) } },
      select: { parkingId: true, effectiveDate: true },
      orderBy: { effectiveDate: 'asc' },
    });
    const effectiveOf = new Map(
      versions.map((version) => [
        Number(version.parkingId),
        fromDbDate(version.effectiveDate),
      ]),
    );
    return lots.map((lot) => ({
      id: lot.id,
      code: lot.code,
      name: lot.name,
      isOpen: lot.isOpen,
      layout: lot.layout,
      upcoming: lot.upcoming,
      effectiveFrom: effectiveOf.get(lot.id) ?? null,
      slots: slots
        .filter((slot) => slot.lotId === lot.id)
        .sort((a, b) => compareSlotLabels(a.code, b.code))
        .map((slot) => ({
          id: slot.id,
          code: slot.code,
          baseStatus: slot.baseStatus,
        })),
    }));
  }

  // ชื่อลานใช้แทนรหัสลาน (ป้ายช่อง "ชื่อลาน · ช่อง") จึงห้ามซ้ำกับลานที่ยังไม่ถูกลบ และห้ามมีตัวคั่นป้าย
  private async assertLotNameFree(name: string, exceptId?: number) {
    if (name.includes(SLOT_LABEL_SEPARATOR.trim())) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'LOT_NAME_INVALID',
        'The lot name cannot contain "·"',
      );
    }
    const taken = await this.prisma.parking.findFirst({
      where: {
        parkingName: name,
        ...ACTIVE_LOT,
        ...(exceptId ? { NOT: { parkingId: exceptId } } : {}),
      },
      select: { parkingId: true },
    });
    if (taken) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'LOT_NAME_TAKEN',
        'This lot name is already used',
      );
    }
  }

  async createLot(user: AuthUser, dto: CreateLotDto): Promise<void> {
    const name = dto.name.trim();
    await this.assertLotNameFree(name);
    const lot = await this.prisma.$transaction(async (tx) => {
      const created = await tx.parking.create({
        data: { parkingName: name, createdBy: user.id },
      });
      await this.layout.createFirstVersion(tx, created.parkingId, user.id);
      return created;
    });
    await this.recordLayoutChange(user, 'LOT_CREATE', 'parking', lot.parkingId);
  }

  async updateLot(
    user: AuthUser,
    id: number,
    dto: UpdateLotDto,
  ): Promise<void> {
    const name = dto.name?.trim();
    if (name !== undefined) {
      await this.assertLotNameFree(name, id);
      await this.prisma.parking.update({
        where: { parkingId: id },
        data: { parkingName: name },
      });
    }
    if (dto.isOpen !== undefined) await this.setLotOpen(user, id, dto.isOpen);
    await this.recordLayoutChange(user, 'LOT_UPDATE', 'parking', id);
  }

  // ปิดลาน = ทุกช่องในลานได้การควบคุม CLOSED (ParkingSlotControl ของ SA) พร้อมเหตุผลปิดลาน
  // เปิดลาน = สิ้นสุดเฉพาะการควบคุมที่มาจากการปิดลาน — ช่องที่ปิด/สงวนไว้เองยังคงเดิม
  private async setLotOpen(
    user: AuthUser,
    id: number,
    open: boolean,
  ): Promise<void> {
    const now = new Date();
    const closedNow = (await closedLotIds(this.prisma, now)).has(id);
    if (open !== closedNow) return;
    if (!open) await this.assertNoUpcomingBookings({ lotId: id });
    await this.prisma.$transaction(async (tx) => {
      if (open) {
        await tx.parkingSlotControl.updateMany({
          where: {
            slot: { parkingId: id },
            ...controlInEffect(now),
            reason: LOT_CLOSED_REASON,
          },
          data: { endDateTime: now },
        });
        return;
      }
      const slots = await tx.parkingSlot.findMany({
        where: { parkingId: id, ...NOT_DELETED_SLOT },
        select: { parkingSlotId: true },
      });
      await tx.parkingSlotControl.createMany({
        data: slots.map((slot) => ({
          parkingSlotId: slot.parkingSlotId,
          slotStatusCode: 'CLOSED',
          startDateTime: now,
          reason: LOT_CLOSED_REASON,
          createdBy: user.id,
        })),
      });
    });
  }

  // บันทึกผังที่แอดมินจัด (null = กลับไปใช้ผังตั้งต้น) พร้อมสร้างช่องใหม่ที่เพิ่มจากหน้าจัดผัง
  // ทั้งหมดอยู่ใน transaction เดียว: ช่องใหม่ไม่เกิดขึ้นถ้าผังบันทึกไม่ผ่าน — ผังแค่จัดตำแหน่ง ไม่กระทบการจองเดิม
  async updateLotLayout(
    user: AuthUser,
    id: number,
    dto: UpdateLotLayoutDto,
  ): Promise<void> {
    const [lot] = await this.prisma.parking.findMany({
      where: { parkingId: id, ...ACTIVE_LOT },
      select: { parkingId: true },
    });
    if (!lot) throw notFound('Lot not found');
    const today = todayInBangkok();
    // ผังมีผลวันนี้ หรือตั้งล่วงหน้า — ย้อนหลังไม่ได้ (การจองที่ผ่านมาอ้างผังเดิม)
    const effectiveFrom = dto.effectiveFrom ?? today;
    if (effectiveFrom < today) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LAYOUT_EFFECTIVE_PAST',
        'A layout cannot start in the past',
      );
    }
    const later = effectiveFrom > today;
    // ช่องใหม่และช่องที่ลบใช้ได้เฉพาะเมื่อมีผัง (กลับไปผังตั้งต้นไม่สร้าง/ไม่ลบช่อง)
    const newSlots =
      dto.layout === null
        ? []
        : (dto.newSlots ?? []).map((code) => code.toUpperCase());
    const deletedCodes = new Set(
      dto.layout === null
        ? []
        : (dto.deletedSlots ?? []).map((code) => code.toUpperCase()),
    );

    const { created, deleted } = await this.prisma.$transaction(async (tx) => {
      // ช่องของผังในวันเริ่มใช้ (ผังที่ตั้งล่วงหน้าอาจต่างจากวันนี้)
      const slots = slotsOnDates(
        await loadActiveSlots(tx, { parkingId: id }),
        await this.layout.layoutIndex(tx),
        [effectiveFrom],
      );
      // เอาช่องออกก่อน: ช่องที่มีการจองตั้งแต่วันเริ่มใช้เอาออกไม่ได้ (ข้อ 6.3) — ทั้งผังไม่ถูกบันทึก บอกเลขช่องใน details
      // มีผลวันนี้ = ลบช่องจากทะเบียนช่องด้วย; ตั้งล่วงหน้า = ช่องยังใช้ได้จนถึงวันเริ่มใช้ (หายจากผังของเวอร์ชันนั้น)
      const toDelete = slots.filter((slot) => deletedCodes.has(slot.code));
      for (const slot of toDelete) {
        await this.assertNoUpcomingBookings(
          { slotId: slot.id },
          tx,
          slot.code,
          later ? effectiveFrom : undefined,
        );
        if (!later) {
          await tx.parkingSlot.update({
            where: { parkingSlotId: slot.id },
            data: { isActive: false },
          });
        }
      }
      let text: string | null = null;
      if (dto.layout !== null) {
        // ช่องที่ลบแล้วต้องไม่อยู่ในผัง (ถ้าอยู่ = LAYOUT_UNKNOWN_SLOT)
        const result = checkLayout(
          dto.layout,
          slots
            .filter((slot) => !deletedCodes.has(slot.code))
            .map((slot) => slot.code),
          newSlots,
        );
        if (!result.ok) throw layoutError(result.problem);
        text = JSON.stringify(result.layout);
      }
      const slotIds: bigint[] = [];
      for (const code of newSlots)
        slotIds.push(await this.addSlot(tx, user, id, code));
      // เวอร์ชันผัง (ParkingLayoutVersion.LayoutJson + ParkingLayoutSlot) มีผลตั้งแต่วันเริ่มใช้
      await this.layout.saveLayout(tx, BigInt(id), user.id, {
        effectiveFrom,
        layoutJson: text,
        slotCodes: [
          ...slots
            .filter((slot) => !deletedCodes.has(slot.code))
            .map((slot) => slot.code),
          ...newSlots,
        ],
      });
      return { created: slotIds, deleted: toDelete.map((slot) => slot.id) };
    });

    for (const slotId of created)
      await this.recordLayoutChange(
        user,
        'SLOT_CREATE',
        'parking_slot',
        slotId,
      );
    for (const slotId of deleted)
      await this.recordLayoutChange(
        user,
        'SLOT_DELETE',
        'parking_slot',
        slotId,
      );
    await this.recordLayoutChange(user, 'LOT_LAYOUT_UPDATE', 'parking', id);
  }

  async deleteLot(user: AuthUser, id: number): Promise<void> {
    await this.assertNoUpcomingBookings({ lotId: id });
    // ลบลาน = Parking.Is_Active 0 (เก็บแถวไว้ให้การจองเก่าอ้างถึง) ช่องในลานถูกลบด้วย
    await this.prisma.$transaction(async (tx) => {
      const slots = await tx.parkingSlot.findMany({
        where: { parkingId: id, ...NOT_DELETED_SLOT },
        select: { parkingSlotId: true },
      });
      await tx.parkingSlot.updateMany({
        where: {
          parkingSlotId: { in: slots.map((slot) => slot.parkingSlotId) },
        },
        data: { isActive: false },
      });
      await tx.parking.update({
        where: { parkingId: id },
        data: { isActive: false },
      });
    });
    await this.recordLayoutChange(user, 'LOT_DELETE', 'parking', id);
  }

  async createSlot(user: AuthUser, dto: CreateSlotDto): Promise<void> {
    const slotId = await this.prisma.$transaction(async (tx) => {
      const created = await this.addSlot(
        tx,
        user,
        dto.lotId,
        dto.code.toUpperCase(),
      );
      await this.layout.syncLayout(tx, BigInt(dto.lotId), user.id);
      return created;
    });
    await this.recordLayoutChange(user, 'SLOT_CREATE', 'parking_slot', slotId);
  }

  // เพิ่มช่องหนึ่งช่องใน transaction ของผู้เรียก (ปุ่มเพิ่มช่อง และช่องใหม่จากหน้าจัดผัง)
  private async addSlot(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    lotId: number,
    code: string,
  ): Promise<bigint> {
    const existing = await tx.parkingSlot.findUnique({
      where: { parkingId_slot: { parkingId: lotId, slot: code } },
    });
    // เพิ่มช่องที่เคยลบไปแล้วกลับมา: ใช้แถวเดิม (ParkingSlot มี unique ลาน + เลขช่อง)
    if (existing && !existing.isActive) {
      await tx.parkingSlot.update({
        where: { parkingSlotId: existing.parkingSlotId },
        data: { isActive: true },
      });
      return existing.parkingSlotId;
    }
    if (existing) throw slotTaken(code);
    const created = await tx.parkingSlot.create({
      data: { parkingId: lotId, slot: code, createdBy: user.id },
    });
    // ลานที่ปิดอยู่: ช่องใหม่ปิดตามลาน (เปิดลานแล้วเปิดพร้อมช่องอื่น)
    if ((await closedLotIds(tx)).has(lotId)) {
      await tx.parkingSlotControl.create({
        data: {
          parkingSlotId: created.parkingSlotId,
          slotStatusCode: 'CLOSED',
          startDateTime: new Date(),
          reason: LOT_CLOSED_REASON,
          createdBy: user.id,
        },
      });
    }
    return created.parkingSlotId;
  }

  // ปิด / สงวนสิทธิ์ = ParkingSlotControl ของ SA: สิ้นสุดการควบคุมเดิม (ใส่ EndDateTime เก็บประวัติ) แล้วเริ่มอันใหม่
  // ตั้งกลับเป็นเปิด = แค่สิ้นสุดการควบคุมเดิม
  async updateSlotStatus(
    user: AuthUser,
    id: number,
    dto: UpdateSlotStatusDto,
  ): Promise<void> {
    const [slot] = await loadActiveSlots(this.prisma, { parkingSlotId: id });
    if (!slot) throw notFound('Slot not found');
    if (slot.baseStatus === dto.baseStatus) return;
    if (dto.baseStatus === 'CLOSED') {
      await this.assertNoUpcomingBookings({ slotId: id });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // สิ้นสุดเฉพาะการควบคุมของช่องนี้เอง — การปิดลานยังมีผลจนกว่าจะเปิดลาน
      await tx.parkingSlotControl.updateMany({
        where: {
          parkingSlotId: id,
          ...controlInEffect(now),
          ...SLOT_OWN_CONTROL,
        },
        data: { endDateTime: now },
      });
      if (dto.baseStatus !== 'OPEN') {
        await tx.parkingSlotControl.create({
          data: {
            parkingSlotId: id,
            slotStatusCode: dto.baseStatus,
            startDateTime: now,
            reason: dto.reason,
            createdBy: user.id,
          },
        });
      }
    });
    await this.audit.record({
      actor: user.id,
      action: 'SLOT_STATUS',
      entity: 'parking_slot',
      entityId: id,
      detail: {
        label: slotLabel(slot.lot.code, slot.code),
        from: slot.baseStatus,
        to: dto.baseStatus,
        ...(dto.reason ? { reason: dto.reason } : {}),
      },
    });
  }

  async deleteSlot(user: AuthUser, id: number): Promise<void> {
    await this.assertNoUpcomingBookings({ slotId: id });
    await this.prisma.$transaction(async (tx) => {
      const slot = await tx.parkingSlot.update({
        where: { parkingSlotId: id },
        data: { isActive: false },
      });
      await this.layout.syncLayout(tx, slot.parkingId, user.id);
    });
    await this.recordLayoutChange(user, 'SLOT_DELETE', 'parking_slot', id);
  }

  // ปิดหรือลบช่องที่ยังมีการจองค้างอยู่ไม่ได้ — ผู้จองชำระเงินไปแล้วและขอคืนไม่ได้ (ข้อ 6.3)
  // client = transaction ของผู้เรียก (ลบช่องพร้อมบันทึกผัง); slotCode = บอกใน details ว่าช่องไหนติดการจอง
  // from = นับการจองตั้งแต่วันนั้น (ผังที่ตั้งล่วงหน้า); ไม่ส่ง = ตั้งแต่เมื่อวาน (รอบข้ามเที่ยงคืนยังใช้อยู่)
  private async assertNoUpcomingBookings(
    target: { slotId?: number | bigint; lotId?: number },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    slotCode?: string,
    from?: string,
  ): Promise<void> {
    const upcoming = await client.bookingDetail.count({
      where: {
        usageDate: {
          gte: toDbDate(from ?? addDays(todayInBangkok(), -1)),
        },
        ...(target.slotId
          ? { parkingSlotId: target.slotId }
          : { slot: { parkingId: target.lotId } }),
        booking: HOLDING_BOOKING,
      },
    });
    if (upcoming > 0) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'SLOT_HAS_BOOKINGS',
        'There are current or upcoming bookings on this slot',
        slotCode ? [slotCode] : undefined,
      );
    }
  }

  // detail.label = ชื่อที่หน้าประวัติแสดงแทน ID ภายใน (ช่อง "อาคารจอด 4 · 12", ลาน "อาคารจอด 4")
  // เก็บตอนบันทึก: ช่องหรือลานที่ถูกลบ/เปลี่ยนชื่อภายหลัง ประวัติยังบอกชื่อ ณ ตอนนั้น
  private async recordLayoutChange(
    user: AuthUser,
    action: string,
    entity: 'parking' | 'parking_slot',
    entityId: number | bigint,
  ): Promise<void> {
    const label = await this.auditLabel(entity, BigInt(entityId));
    await this.audit.record({
      actor: user.id,
      action,
      entity,
      entityId: entityId.toString(),
      ...(label ? { detail: { label } } : {}),
    });
  }

  // อ่านรวมช่องและลานที่ลบแล้ว (ลบแบบเก็บแถวไว้ — ParkingSlotExtra/ParkingExtra.DeletedAt)
  private async auditLabel(
    entity: 'parking' | 'parking_slot',
    id: bigint,
  ): Promise<string | null> {
    if (entity === 'parking') {
      const lot = await this.prisma.parking.findUnique({
        where: { parkingId: id },
        select: { parkingName: true },
      });
      return lot?.parkingName ?? null;
    }
    const slot = await this.prisma.parkingSlot.findUnique({
      where: { parkingSlotId: id },
      select: { slot: true, parking: { select: { parkingName: true } } },
    });
    return slot ? slotLabel(slot.parking.parkingName, slot.slot) : null;
  }
}
