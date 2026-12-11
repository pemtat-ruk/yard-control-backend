import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { nextDocumentNo } from '../../common/document-no.js';
import { loadPeople } from '../../common/people.js';
import {
  bangkokInstant,
  toDbDate,
  todayInBangkok,
} from '../../common/service-date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { labelOf, parseSlotLabel } from '../yard/domain/slot-label.js';
import { AuditService, parseAuditDetail } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import {
  CrmClient,
  type CrmCustomer,
  type CrmLookup,
} from '../crm/crm.client.js';
import { EventsService } from '../events/events.service.js';
import { BLOCKING_FINE } from '../fine/blocking-fine.js';
import { loadOtherVehicles } from '../inspection/other-vehicle.js';
import { LayoutService, type Catalog } from '../layout/layout.service.js';
import { createNotification } from '../notification/notification-log.js';
import { importDepositDueAt } from '../payment/domain/deadline.js';
import {
  otherVehicleBlock,
  overlaps,
  requestWindows,
} from '../yard/domain/other-vehicle.js';
import {
  loadActiveSlots,
  loadClosures,
  loadOccupancies,
  lockSlot,
  type SlotRow,
} from '../yard/yard-store.js';
import { BOOKING_INCLUDE, toBookingView } from './booking-record.js';
import { BookingService } from './booking.service.js';
import { importDetailUsages } from './domain/import-detail.js';
import { isSameCustomer } from './domain/import-customers.js';
import type { ImportRow } from './domain/import-file.js';
import { parseImport } from './domain/import-template.js';
import {
  BOOKING_ACTIVE,
  BOOKING_TYPE_CODE,
  CHANNEL_IMPORT,
  PAY_WAITING,
  PAYMENT_TYPE_CODE,
  type BookingStatus,
} from './domain/booking-status.js';
import { parseImportDetail } from './domain/import-history.js';
import {
  expandRounds,
  listRounds,
  roundLabel,
  serviceDates,
  usageWindow,
  validateBookingRequest,
  type BookingRequest,
  type RoundSchedule,
} from './domain/rounds.js';
import { RoundsService } from '../rounds/rounds.service.js';

import { importFileType } from './domain/import-file-type.js';
import { recordSystemLog } from '../../common/system-error-log.js';
import type { ImportBookingsDto } from './dto/import-bookings.dto.js';

// ผลตรวจหนึ่งแถว: ผ่านแล้วนำเข้าได้ ไม่ผ่านบอกเหตุผลเป็น code (หน้าเว็บแปลเป็นข้อความ)
export type ImportRowView = {
  line: number;
  lines: number[]; // ทุกแถวในไฟล์ที่รวมเป็นใบจองนี้
  customerName: string | null;
  slots: string[];
  startDate: string;
  endDate: string;
  roundLabel: string;
  roundCount: number;
  days: number;
  totalAmount: number;
  errors: string[];
};

export type ImportPreview = {
  rows: ImportRowView[];
  validCount: number;
  totalAmount: number;
};

export type ImportResult = { bookingNos: string[] };

export type ImportHistoryItem = {
  id: number;
  importedAt: string;
  importedBy: string | null;
  fileName: string | null; // การนำเข้าก่อนมีการเก็บชื่อไฟล์ = null
  count: number;
  bookingNos: string[];
};

// Screen Design หน้า 14 "ดูรายละเอียด": การจองที่สร้างจากไฟล์หนึ่ง พร้อมสถานะปัจจุบัน
export type ImportedBooking = {
  id: string;
  bookingNo: string;
  customerName: string;
  slots: string[];
  startDate: string;
  endDate: string;
  status: BookingStatus;
};

const IMPORT_HISTORY_LIMIT = 50;
// ไฟล์เต็ม 1,000 แถวใช้เวลาบันทึกเกิน 5 วินาที (ค่าตั้งต้นของ Prisma)
const IMPORT_TRANSACTION = { maxWait: 10_000, timeout: 120_000 };

// ข้อมูลลูกค้าที่ใช้ตรวจและบันทึกลง ImportFileDetail
const CUSTOMER_SELECT = {
  cusId: true,
  cusType: true,
  firstName: true,
  lastName: true,
  telephone: true,
  laborCode: true,
  coatNo: true,
  isActive: true,
} satisfies Prisma.CRMCustomerSelect;
type ImportCustomer = Prisma.CRMCustomerGetPayload<{
  select: typeof CUSTOMER_SELECT;
}>;

// ผลหาลูกค้าของแถว: customer = มีใน CRMCustomer แล้ว, crm = ข้อมูลจาก CRM
// เพิ่มหรืออัปเดต CRMCustomer ตาม crm ตอนยืนยันนำเข้าเท่านั้น (มีแต่ crm = ลูกค้าใหม่)
type ResolvedCustomer = {
  customer: ImportCustomer | null;
  crm: CrmCustomer | null;
  crmAt: Date | null;
  error: string | null;
};

type CheckedRow = ImportRowView & {
  source: ImportRow;
  customer: ImportCustomer | null;
  crm: CrmCustomer | null;
  crmAt: Date | null;
  slotRows: SlotRow[];
  slotIds: number[];
  request: BookingRequest;
  price: number;
  schedule: RoundSchedule;
};

// ตารางรอบที่ใช้ตั้งแต่วันนี้ ในรูปที่เทียบกันได้
const schedulesOf = (catalog: Catalog, now: Date) =>
  JSON.stringify(catalog.schedulesFrom(todayInBangkok(now)));

const occupancyKey = (slotId: number, date: string, round: number) =>
  `${slotId}:${date}:${round}`;

// ข้อ 2: ฝ่ายบริการลูกค้านำเข้าการจองระยะยาวของลูกค้าประจำ
// รายการที่นำเข้าชำระแบบวันต่อวัน:
// ชำระ 1 วันภายใน 1 ชั่วโมง (เป็นค่าบริการวันสุดท้าย) วันที่เหลือชำระภายในเที่ยงคืนก่อนวันใช้งาน
// งวดใดไม่จ่ายตามกำหนด งานตามเวลายกเลิกทั้งรายการ — ลูกค้าได้แจ้งเตือนในเว็บทันทีที่นำเข้า
@Injectable()
export class BookingImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly layout: LayoutService,
    private readonly audit: AuditService,
    private readonly rounds: RoundsService,
    private readonly bookings: BookingService,
    private readonly auth: AuthService,
    private readonly crm: CrmClient,
    private readonly events: EventsService,
  ) {}

  async preview(
    user: AuthUser,
    csv: string,
    now: Date = new Date(),
  ): Promise<ImportPreview> {
    const { rows } = await this.check(user, csv, now);
    return summarize(rows);
  }

  // ทั้งไฟล์ต้องผ่านทุกแถว แล้วบันทึกใน transaction เดียว (ไม่มีการนำเข้าครึ่งไฟล์)
  async commit(
    user: AuthUser,
    { csv, fileName, fileSize }: ImportBookingsDto,
    now: Date = new Date(),
  ): Promise<ImportResult> {
    const { rows, schedules } = await this.check(user, csv, now);
    if (rows.some((row) => row.errors.length > 0)) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BOOKING_IMPORT_INVALID',
        'Some rows cannot be imported; check the preview',
      );
    }

    const { bookingNos, importFileNo } = await this.prisma.$transaction(
      async (tx) => {
        // ระหว่างรอ CRM ตารางรอบอาจถูกเปลี่ยน — ผลตรวจใช้ไม่ได้แล้ว ต้องตรวจไฟล์ใหม่
        await this.layout.lockRoundsForUse(tx);
        const catalog = await this.layout.catalog(tx);
        if (schedulesOf(catalog, now) !== schedules) {
          throw new ApiException(
            HttpStatus.CONFLICT,
            'ROUND_CONFIG_CHANGED',
            'The round schedule changed during the import; check the file again',
          );
        }
        // ล็อกแถวช่องทั้งหมดในไฟล์ (เรียงตามรหัส) แล้วตรวจซ้อนอีกครั้งก่อนบันทึก
        const slotIds = [...new Set(rows.flatMap((row) => row.slotIds))].sort(
          (a, b) => a - b,
        );
        for (const slotId of slotIds) {
          await lockSlot(tx, slotId);
        }
        if (await this.anyTaken(tx, rows)) {
          throw new ApiException(
            HttpStatus.CONFLICT,
            'BOOKING_SLOT_TAKEN',
            'One or more slots were just booked by someone else',
          );
        }
        const blocked = await this.otherVehicleRows(
          tx,
          rows,
          catalog,
          new Date(),
        );
        if (blocked.length > 0) {
          throw new ApiException(
            HttpStatus.CONFLICT,
            'BOOKING_SLOT_OTHER_VEHICLE',
            'Another vehicle is parked in a slot; its current and next rounds cannot be booked',
          );
        }
        // ตรวจและรอล็อกอาจใช้เวลานาน: เริ่มนับ 1 ชั่วโมงจากตอนบันทึก และต้องยังไม่เลยเที่ยงคืนก่อนวันแรก
        const savedAt = new Date();
        if (rows.some((row) => bangkokInstant(row.startDate, 0) <= savedAt)) {
          throw new ApiException(
            HttpStatus.CONFLICT,
            'BOOKING_IMPORT_INVALID',
            'The first day has already started; check the file again',
          );
        }
        await this.saveCustomers(tx, rows, user.id);
        const created: string[] = [];
        for (const row of rows) {
          const dates = serviceDates(row.request);
          const bookingNo = await nextDocumentNo(tx, 'BK', user.id, now);
          await tx.bookingHeader.create({
            data: {
              bookingNo,
              bookingDate: now,
              bookingCusId: customerOfRow(row).cusId,
              bookingChannel: CHANNEL_IMPORT,
              bookingType: BOOKING_TYPE_CODE.LONG,
              paymentType: PAYMENT_TYPE_CODE.DAILY,
              paymentStatus: PAY_WAITING,
              bookingStatus: BOOKING_ACTIVE,
              totalAmount: row.totalAmount,
              createdBy: user.id,
              createdDate: now,
            },
          });
          await tx.bookingDetail.createMany({
            data: expandRounds(row.request, row.schedule).flatMap((key) =>
              row.slotRows.map((slot) => {
                const roundId = catalog.roundIdOf(
                  key.serviceDate,
                  key.roundIndex,
                );
                if (roundId === null) {
                  throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    'BOOKING_SLOT_NOT_BOOKABLE',
                    'One or more slots have no layout or rounds on these dates',
                  );
                }
                return {
                  bookingNo,
                  usageDate: toDbDate(key.serviceDate),
                  parkingSlotId: BigInt(slot.id),
                  roundId,
                  amount: row.price,
                };
              }),
            ),
          });
          await this.bookings.createSchedules(tx, {
            bookingNo,
            dates,
            dailyAmount: row.totalAmount / dates.length,
            // วันสุดท้ายชำระภายใน 1 ชั่วโมง วันอื่นภายในเที่ยงคืนก่อนวันใช้งาน
            dueAt: (date) =>
              date === dates[dates.length - 1]
                ? importDepositDueAt(savedAt, dates[0])
                : bangkokInstant(date, 0),
            payNowDates: [],
            paymentTransNo: null,
            actor: user.id,
          });
          await createNotification(
            tx,
            {
              recipientType: 'CUSTOMER',
              recipientCode: customerOfRow(row).cusId,
              type: 'PAYMENT_DUE',
              message: `${bookingNo} · ${row.slots.join(', ')}`,
              transId: bookingNo,
            },
            savedAt,
          );
          created.push(bookingNo);
        }
        // ไฟล์ที่นำเข้า (ImportFile ของ SA) — ไม่ได้เก็บตัวไฟล์ไว้บนเซิร์ฟเวอร์ FilePath จึงว่าง
        const fileNo = await nextDocumentNo(tx, 'I', user.id, now);
        await tx.importFile.create({
          data: {
            importFileNo: fileNo,
            fileName: fileName?.trim() || null,
            fileType: importFileType(fileName),
            // หน้าเว็บแปลง Excel เป็น CSV ก่อนส่ง จึงแจ้งขนาดไฟล์จริงมาด้วย
            fileSize: BigInt(fileSize ?? Buffer.byteLength(csv, 'utf8')),
            // จำนวนแถวในไฟล์ (หลายแถวรวมเป็นใบจองเดียวได้)
            totalRecord: rows.reduce((sum, row) => sum + row.lines.length, 0),
            createdBy: user.id,
            createdDate: now,
          },
        });
        // รายการในไฟล์ (ImportFileDetail) อยู่ใน transaction เดียวกับการจอง — บันทึกไม่ได้ = ไม่นำเข้าทั้งไฟล์
        await tx.importFileDetail.createMany({
          data: rows.flatMap((row) =>
            importDetailUsages(
              expandRounds(row.request, row.schedule),
              row.slotRows,
              row.schedule,
            ).map((usage) => ({
              importFileNo: fileNo,
              cusType: customerOfRow(row).cusType,
              usageDate: toDbDate(usage.serviceDate),
              name: customerName(customerOfRow(row)),
              parkingId: BigInt(usage.lotId),
              parkingName: usage.lotName,
              slot: usage.slotCode,
              round: usage.round,
              startTime: usage.startTime,
              endTime: usage.endTime,
              roundSequence: usage.roundSequence,
              laborCode: customerOfRow(row).laborCode,
              coatNo: customerOfRow(row).coatNo,
              telephone: customerOfRow(row).telephone,
              remark: row.source.remarks?.[usage.serviceDate],
              crmExtractDateTime: row.crmAt,
              userCodeOnlineOaDmp: row.crm?.onlineOaDmp,
              userCodeOnlineOaInse: row.crm?.onlineOaInse,
              isActive: true,
              createdBy: user.id,
              createdDate: now,
            })),
          ),
        });
        return { bookingNos: created, importFileNo: fileNo };
      },
      IMPORT_TRANSACTION,
    );

    this.events.notificationsCreated(
      rows.map((row) => customerOfRow(row).cusId),
    );

    // เลขที่การจองที่สร้างจากไฟล์: ImportFileDetail ไม่มี BookingNo จึงเก็บใน AuditLog โดยอ้างเลขที่ไฟล์ (TransID)
    await this.audit.record({
      actor: user.id,
      action: 'BOOKING_IMPORT',
      entity: 'booking',
      entityId: importFileNo,
      detail: {
        count: bookingNos.length,
        bookingNos,
        fileName: fileName?.trim() || null,
      },
    });
    return { bookingNos };
  }

  // Screen Design "รายการที่นำเข้า": ไฟล์ที่นำเข้าแล้ว ใคร เมื่อไร กี่รายการ และเลขที่การจองที่สร้าง
  // ไฟล์จาก ImportFile, เลขที่การจองจาก AuditLog ของไฟล์นั้น
  async history(): Promise<ImportHistoryItem[]> {
    const files = await this.prisma.importFile.findMany({
      orderBy: { id: 'desc' },
      take: IMPORT_HISTORY_LIMIT,
    });
    const [people, bookingNosOf] = await Promise.all([
      loadPeople(
        this.prisma,
        files.map((file) => file.createdBy),
      ),
      this.importedBookingNos(files.map((file) => file.importFileNo)),
    ]);
    return files.map((file) => {
      const bookingNos = bookingNosOf.get(file.importFileNo ?? '') ?? [];
      return {
        id: Number(file.id),
        importedAt: (file.createdDate ?? new Date(0)).toISOString(),
        importedBy: file.createdBy
          ? (people.get(file.createdBy)?.name ?? file.createdBy)
          : null,
        fileName: file.fileName,
        // จำนวนการจองที่สร้าง — TotalRecord คือจำนวนแถวในไฟล์
        count: bookingNos.length,
        bookingNos,
      };
    });
  }

  // เลขที่การจองของแต่ละไฟล์ (จาก AuditLog ที่ TransID = เลขที่ไฟล์)
  private async importedBookingNos(
    fileNos: (string | null)[],
  ): Promise<Map<string, string[]>> {
    const nos = fileNos.filter((no): no is string => no !== null);
    if (nos.length === 0) return new Map();
    const logs = await this.prisma.auditLog.findMany({
      where: { actionType: 'BOOKING_IMPORT', transId: { in: nos } },
      select: { transId: true, newValue: true },
    });
    return new Map(
      logs.map((log) => [
        log.transId ?? '',
        parseImportDetail(parseAuditDetail(log.newValue)).bookingNos,
      ]),
    );
  }

  async historyDetail(id: number): Promise<ImportedBooking[]> {
    const file = await this.prisma.importFile.findUnique({
      where: { id: BigInt(id) },
    });
    if (!file) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'RECORD_NOT_FOUND',
        'Import not found',
      );
    }
    const bookingNos =
      (await this.importedBookingNos([file.importFileNo])).get(
        file.importFileNo ?? '',
      ) ?? [];
    const bookings = await this.prisma.bookingHeader.findMany({
      where: { bookingNo: { in: bookingNos } },
      include: BOOKING_INCLUDE,
      orderBy: { bookingNo: 'asc' },
    });
    const now = new Date();
    const scheduleFor = await this.rounds.resolver();
    return bookings.map((booking) => {
      const view = toBookingView(
        booking,
        now,
        todayInBangkok(now),
        scheduleFor,
      );
      return {
        id: view.id,
        bookingNo: view.bookingNo,
        customerName: view.customerName,
        slots: view.slots,
        startDate: view.startDate,
        endDate: view.endDate,
        status: view.status as BookingStatus,
      };
    });
  }

  private async check(
    user: AuthUser,
    csv: string,
    now: Date,
  ): Promise<{ rows: CheckedRow[]; schedules: string }> {
    const catalog = await this.layout.catalog();
    const parsed = parseImport(csv, (date) => catalog.scheduleStartOn(date));
    if (!parsed.ok) {
      await recordSystemLog(
        this.prisma,
        {
          level: 'WARNING',
          module: 'IMPORT',
          functionName: 'ValidateImportFile',
          code: 'INVALID_FILE_FORMAT',
          message: 'รูปแบบไฟล์นำเข้าไม่ถูกต้อง',
          referenceType: 'IMPORT_FILE',
          createdBy: user.id,
        },
        now,
      );
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        parsed.error,
        parsed.error === 'IMPORT_HEADER_INVALID'
          ? 'The first line must be the template header'
          : 'The file has too many rows',
      );
    }
    const today = todayInBangkok(now);
    // CRM ก่อน (แรงงานอาจรอครึ่งนาที) แล้วค่อยโหลดช่องและผัง จะได้เป็นข้อมูลล่าสุด
    const customers = await this.resolveCustomers(parsed.rows);
    const withFine = await this.customersWithUnpaidFine(
      [...customers.values()].flatMap(({ customer }) =>
        customer ? [customer.cusId] : [],
      ),
    );

    const [slots, layoutIndex] = await Promise.all([
      this.findSlots(parsed.rows),
      this.layout.layoutIndex(),
    ]);
    const isClosed = await loadClosures(this.prisma, [...slots.values()], now);
    const scheduleFor = (date: string) => catalog.scheduleFor(date);
    const rows: CheckedRow[] = [];
    for (const row of parsed.rows) {
      const errors: string[] = [...row.errors];
      // เวลาในไฟล์ → เลขรอบตามตารางรอบของวันที่จอง (แบบฟอร์มของ SA แยกใบตรงวันที่ตารางเปลี่ยนแล้ว
      // ทุกวันในใบจึงใช้ตารางเดียวกัน; แบบเดิมที่คร่อมวันเปลี่ยนได้ ROUND_SCHEDULE_CHANGES)
      const shapeOk = row.errors.length === 0;
      const schedule = scheduleFor(row.startDate);
      const startRound = listRounds(schedule).findIndex((round) =>
        // แบบฟอร์มของ SA ระบุทั้งเวลาเริ่มและสิ้นสุด ต้องตรงกับรอบหนึ่งพอดี
        row.endTime !== undefined
          ? round.label === `${row.startTime}-${row.endTime}`
          : round.label.startsWith(row.startTime) ||
            round.label.startsWith(row.startTime.replace(/:00$/, ':01')),
      );
      if (shapeOk && startRound < 0) errors.push('IMPORT_TIME_INVALID');
      const resolved = customers.get(row);
      const customer = resolved?.customer ?? null;
      if (resolved?.error) errors.push(resolved.error);
      else if (resolved && !namesMatch(row, resolved)) {
        errors.push('IMPORT_NAME_MISMATCH');
      }
      if (customer && withFine.has(customer.cusId)) {
        errors.push('BOOKING_UNPAID_FINE');
      }
      const rowSlots = row.slotCodes.map((code) => slots.get(code));
      if (rowSlots.some((slot) => slot === undefined)) {
        errors.push('IMPORT_SLOT_NOT_FOUND');
      }

      const request: BookingRequest = {
        startDate: row.startDate,
        endDate: row.endDate,
        startRound: Math.max(startRound, 0),
        roundCount: row.roundCount,
        skipDates: row.skipDates,
      };
      if (shapeOk && startRound >= 0) {
        errors.push(
          ...validateBookingRequest(
            request,
            today,
            scheduleFor,
            now,
            row.series?.startDate,
          ),
        );
        // แบบฟอร์มของ SA นับทุกวันของชุดเดียวกัน แม้ถูกแยกเป็นหลายใบ
        if ((row.series?.days ?? serviceDates(request).length) <= 1) {
          errors.push('IMPORT_NOT_LONG_TERM');
        }
        // วันแรกต้องชำระภายในเที่ยงคืนก่อนวันนั้น — วันนี้ผ่านเที่ยงคืนมาแล้ว
        if (row.startDate <= today) errors.push('IMPORT_START_NOT_FUTURE');
      }
      const dates = shapeOk ? serviceDates(request) : [];
      // วันที่ยังไม่มีชุดรอบในฐานข้อมูล บันทึกการจองไม่ได้
      if (
        shapeOk &&
        startRound >= 0 &&
        expandRounds(request, schedule).some(
          (key) => catalog.roundIdOf(key.serviceDate, key.roundIndex) === null,
        )
      ) {
        errors.push('IMPORT_TIME_INVALID');
      }
      // ปิดช่อง/ปิดลานดูตามเวลาที่จะใช้จริงของแต่ละวัน ช่องสงวนสิทธิ์จองให้ลูกค้าประจำได้ (ข้อ 5)
      const windows =
        startRound < 0
          ? []
          : dates.map((date) =>
              usageWindow(date, startRound, row.roundCount, schedule),
            );
      if (
        rowSlots.some(
          (slot) => slot && windows.some((window) => isClosed(slot, window)),
        )
      ) {
        errors.push('BOOKING_SLOT_NOT_BOOKABLE');
      }
      // ช่องต้องอยู่ในผังทุกวันที่จอง (ผังที่ตั้งล่วงหน้าอาจเอาช่องออก)
      if (
        rowSlots.some(
          (slot) =>
            slot && !layoutIndex.hasSlotOnAll(slot.lotId, slot.id, dates),
        )
      ) {
        errors.push('BOOKING_SLOT_NOT_BOOKABLE');
      }
      const price = shapeOk ? catalog.priceFor(row.startDate) : 0;
      rows.push({
        line: row.line,
        lines: row.lines ?? [row.line],
        source: row,
        // ชื่อล่าสุดจาก CRM คือชื่อที่จะบันทึก (CRM ไม่มีชื่อ = ชื่อเดิมในระบบ)
        customerName:
          resolved?.crm?.fullName.trim() ||
          (customer ? customerName(customer) : null),
        customer,
        crm: resolved?.crm ?? null,
        crmAt: resolved?.crmAt ?? null,
        slots: row.slotCodes,
        slotRows: rowSlots.flatMap((slot) => (slot ? [slot] : [])),
        slotIds: rowSlots.flatMap((slot) => (slot ? [slot.id] : [])),
        startDate: row.startDate,
        endDate: row.endDate,
        roundLabel:
          shapeOk && startRound >= 0 ? roundLabel(startRound, schedule) : '',
        roundCount: row.roundCount,
        days: dates.length,
        totalAmount:
          dates.length * row.slotCodes.length * row.roundCount * price,
        errors: [...new Set(errors)],
        request,
        price,
        schedule,
      });
    }
    for (const row of await this.otherVehicleRows(
      this.prisma,
      rows,
      catalog,
      now,
    ))
      row.errors.push('BOOKING_SLOT_OTHER_VEHICLE');
    await this.markTakenSlots(rows);
    return { rows, schedules: schedulesOf(catalog, now) };
  }

  // ช่อง × วัน × รอบของแถว (รวมรอบที่ล้นข้ามเที่ยงคืน — นับเป็นวันถัดไป)
  private keysOf(row: CheckedRow): string[] {
    return expandRounds(row.request, row.schedule).flatMap((key) =>
      row.slotIds.map((slotId) =>
        occupancyKey(slotId, key.serviceDate, key.roundIndex),
      ),
    );
  }

  private async takenKeys(
    client: Parameters<typeof loadOccupancies>[0],
    rows: CheckedRow[],
  ): Promise<Set<string>> {
    const dates = rows
      .flatMap((row) =>
        expandRounds(row.request, row.schedule).map((key) => key.serviceDate),
      )
      .sort();
    if (dates.length === 0) return new Set();
    const existing = await loadOccupancies(
      client,
      { from: dates[0], to: dates[dates.length - 1] },
      { slotIds: [...new Set(rows.flatMap((row) => row.slotIds))] },
    );
    return new Set(
      existing.map((row) =>
        occupancyKey(row.slotId, row.serviceDate, row.roundIndex),
      ),
    );
  }

  private async anyTaken(
    client: Parameters<typeof loadOccupancies>[0],
    rows: CheckedRow[],
  ): Promise<boolean> {
    const taken = await this.takenKeys(client, rows);
    return rows.some((row) => this.keysOf(row).some((key) => taken.has(key)));
  }

  // แถวที่จองรอบปัจจุบันหรือรอบถัดไปของช่องที่มีรถคันอื่นจอดอยู่
  private async otherVehicleRows(
    client: Parameters<typeof loadOccupancies>[0],
    rows: CheckedRow[],
    catalog: Catalog,
    now: Date,
  ): Promise<CheckedRow[]> {
    const block = otherVehicleBlock(now, (date) => catalog.scheduleFor(date));
    const near = rows.filter(
      (row) =>
        row.errors.length === 0 &&
        requestWindows(row.request, row.schedule).some((window) =>
          overlaps(window, block),
        ),
    );
    if (near.length === 0) return [];
    const parked = await loadOtherVehicles(client);
    return near.filter((row) => row.slotIds.some((id) => parked.has(id)));
  }

  // ช่องที่มีคนจองไว้แล้ว และช่องที่แถวก่อนหน้าในไฟล์เดียวกันจองไปแล้ว
  private async markTakenSlots(rows: CheckedRow[]): Promise<void> {
    const ready = rows.filter((row) => row.errors.length === 0);
    if (ready.length === 0) return;
    const taken = await this.takenKeys(this.prisma, ready);
    const claimed = new Set<string>();
    for (const row of ready) {
      const keys = this.keysOf(row);
      if (keys.some((key) => taken.has(key))) {
        row.errors.push('BOOKING_SLOT_TAKEN');
      } else if (keys.some((key) => claimed.has(key))) {
        row.errors.push('IMPORT_SLOT_TAKEN_IN_FILE');
      } else {
        keys.forEach((key) => claimed.add(key));
      }
    }
  }

  // ทุกแถวต้องตรวจกับ CRM ใหม่ทุกครั้ง ทั้งตอนตรวจไฟล์และตอนยืนยัน (SA 30 พ.ย. 2569):
  // แรงงานใช้เบอร์ + เลขบัตร, ผู้ซื้อใช้เบอร์ — ไม่พบ ยังไม่ลงทะเบียน หรือ CRM ไม่ตอบ = นำเข้าไม่ได้
  // แม้ลูกค้าจะมีในระบบแล้ว; ข้อมูลในระบบโหลดหลัง CRM ตอบ จะได้เป็นข้อมูลล่าสุด
  private async resolveCustomers(
    rows: ImportRow[],
  ): Promise<Map<ImportRow, ResolvedCustomer>> {
    const lookups = new Map(
      rows
        .map(lookupOf)
        .filter((lookup) => lookup !== null)
        .map((lookup) => [lookupKey(lookup), lookup]),
    );
    const found =
      lookups.size === 0
        ? []
        : await this.crm.findCustomers([...lookups.values()]);
    const checkedAt = new Date();
    const crmOf = new Map(
      [...lookups.keys()].map((key, index) => [key, found[index]]),
    );
    const known = await this.findCustomers(rows);
    return new Map(
      rows.map((row) => {
        const lookup = lookupOf(row);
        // ข้อมูลไม่ครบ: แถวมีข้อผิดพลาดจากการอ่านไฟล์แล้ว
        if (!lookup) return [row, NO_CUSTOMER];
        const local = localCustomer(row, known);
        const crm = crmOf.get(lookupKey(lookup)) ?? null;
        return [
          row,
          {
            customer: local.customer,
            crm,
            crmAt: crm ? checkedAt : null,
            error: local.error ?? crmError(crm),
          },
        ];
      }),
    );
  }

  // ข้อมูลลูกค้าจาก CRM → CRMCustomer: เพิ่มลูกค้าใหม่ และอัปเดตลูกค้าเดิมที่ข้อมูลเปลี่ยน (Workflow ข้อ 4)
  // เรียกหลังทุกแถวผ่านแล้วเท่านั้น และอยู่ใน transaction เดียวกับการจอง: นำเข้าไม่สำเร็จ = ไม่มีอะไรเปลี่ยน (SA 30 พ.ย. 2569)
  private async saveCustomers(
    tx: Prisma.TransactionClient,
    rows: CheckedRow[],
    actor: string,
  ): Promise<void> {
    const saved = new Map<string, ImportCustomer>();
    for (const row of rows) {
      const lookup = lookupOf(row.source);
      if (!row.crm || !lookup) continue;
      const key = lookupKey(lookup);
      const customer =
        saved.get(key) ??
        (await this.auth.saveCrmCustomer(
          row.crm,
          lookup.userType,
          lookup.phone,
          lookup.laborCardNo,
          actor,
          tx,
        ));
      const sameAsChecked =
        row.customer === null || row.customer.cusId === customer?.cusId;
      if (!customer?.isActive || !sameAsChecked) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'BOOKING_IMPORT_INVALID',
          'A customer changed while importing; check the file again',
        );
      }
      saved.set(key, customer);
      row.customer = customer;
    }
  }

  // ผู้ขอใช้บริการในระบบ: ค้นด้วยหมายเลขบัตรแรงงาน (เสื้อเขียว) หรือเบอร์โทร (ผู้ซื้อ)
  private async findCustomers(rows: ImportRow[]) {
    const customers = await this.prisma.cRMCustomer.findMany({
      where: {
        OR: [
          { laborCode: { in: uniqueText(rows.map((row) => row.laborCardNo)) } },
          { telephone: { in: uniqueText(rows.map((row) => row.phone)) } },
        ],
      },
      select: CUSTOMER_SELECT,
    });
    const byKey = new Map<string, ImportCustomer>();
    for (const customer of customers) {
      if (customer.laborCode) byKey.set(`card:${customer.laborCode}`, customer);
      if (customer.telephone) {
        byKey.set(`phone:${customer.telephone}`, customer);
      }
    }
    return byKey;
  }

  // ช่องในไฟล์ = ลานจอด + รหัสช่อง (เลขช่องซ้ำกันข้ามลาน) รวมเป็นป้ายเต็ม "อาคารจอด 5 · 12"
  private async findSlots(rows: ImportRow[]) {
    const wanted = [...new Set(rows.flatMap((row) => row.slotCodes))]
      .map(parseSlotLabel)
      .filter((label) => label !== null);
    const slots =
      wanted.length === 0
        ? []
        : await loadActiveSlots(this.prisma, {
            // OR ทีละคู่ (ลาน + ช่อง) หลายร้อยคู่ทำให้ SQL Server วางแผนช้ากว่า 10 วินาที
            // จึงค้นกว้างขึ้นด้วย IN — ช่องที่เกินมาไม่มีผล เพราะจับคู่ด้วยป้ายเต็มด้านล่าง
            slot: { in: [...new Set(wanted.map((label) => label.code))] },
            AND: {
              parking: {
                parkingName: {
                  in: [...new Set(wanted.map((label) => label.lot))],
                },
              },
            },
          });
    return new Map(slots.map((slot) => [labelOf(slot), slot]));
  }

  private async customersWithUnpaidFine(ids: string[]): Promise<Set<string>> {
    const fines = await this.prisma.fine.findMany({
      where: {
        ...BLOCKING_FINE,
        booking: { bookingCusId: { in: ids } },
      },
      select: { booking: { select: { bookingCusId: true } } },
    });
    return new Set(
      fines.flatMap((fine) =>
        fine.booking ? [fine.booking.bookingCusId] : [],
      ),
    );
  }
}

const uniqueText = (values: string[]) => [...new Set(values.filter(Boolean))];

type LocalCustomer = Pick<ResolvedCustomer, 'customer' | 'error'>;

const NO_CUSTOMER: ResolvedCustomer = {
  customer: null,
  crm: null,
  crmAt: null,
  error: null,
};

function crmError(crm: CrmCustomer | null): string | null {
  if (!crm) return 'IMPORT_CUSTOMER_NOT_FOUND';
  return crm.registered ? null : 'CRM_NOT_REGISTERED';
}

// ข้อมูลในระบบต้องตรงกับไฟล์: เบอร์ ประเภท และบัตร (แรงงาน); ไม่มีเบอร์นี้ = ลูกค้าใหม่
function localCustomer(
  row: ImportRow,
  customers: Map<string, ImportCustomer>,
): LocalCustomer {
  const { userType } = row;
  const customer = customers.get(`phone:${row.phone}`);
  // บัตรนี้เป็นของเบอร์อื่นในระบบ: ไม่เดาว่าใครถูก ให้เจ้าหน้าที่ตรวจ
  const cardOwner = row.laborCardNo
    ? customers.get(`card:${row.laborCardNo}`)
    : undefined;
  if (cardOwner && cardOwner.cusId !== customer?.cusId) {
    return { customer: null, error: 'IMPORT_CARD_PHONE_MISMATCH' };
  }
  if (!customer) return { customer: null, error: null };
  if (userTypeOf(customer.cusType) !== userType) {
    return { customer: null, error: 'CUSTOMER_TYPE_MISMATCH' };
  }
  if (!customer.isActive) {
    return { customer: null, error: 'CUSTOMER_INACTIVE' };
  }
  if (userType === 'GREEN_SHIRT' && customer.laborCode !== row.laborCardNo) {
    return { customer: null, error: 'IMPORT_CARD_PHONE_MISMATCH' };
  }
  return { customer, error: null };
}

function lookupOf(row: ImportRow): CrmLookup | null {
  if (
    row.phone === '' ||
    (row.userType === 'GREEN_SHIRT' && row.laborCardNo === '')
  ) {
    return null;
  }
  return {
    userType: row.userType,
    phone: row.phone,
    laborCardNo: row.laborCardNo || undefined,
  };
}

// ชื่อที่เลือกในไฟล์ทุกแถวต้องตรงกับชื่อใน CRM ของเบอร์/บัตรนั้น (ไม่ได้ใส่ชื่อ = ไม่ตรวจ)
function namesMatch(row: ImportRow, { crm }: ResolvedCustomer): boolean {
  if (!crm) return true;
  const name = crm.fullName;
  return (row.names ?? []).every((label) =>
    isSameCustomer(label, {
      name,
      phone: row.phone,
      laborCardNo: row.laborCardNo,
    }),
  );
}

const lookupKey = (lookup: CrmLookup) =>
  `${lookup.userType}:${lookup.phone}:${lookup.laborCardNo ?? ''}`;

// ทุกแถวผ่านการตรวจและเพิ่มลูกค้าใหม่แล้วก่อนบันทึก จึงต้องมีลูกค้าเสมอ
function customerOfRow(row: CheckedRow): ImportCustomer {
  if (!row.customer) throw new Error(`Import row ${row.line} has no customer`);
  return row.customer;
}

function summarize(rows: CheckedRow[]): ImportPreview {
  const valid = rows.filter((row) => row.errors.length === 0);
  return {
    rows: rows.map((row) => ({
      line: row.line,
      lines: row.lines,
      customerName: row.customerName,
      slots: row.slots,
      startDate: row.startDate,
      endDate: row.endDate,
      roundLabel: row.roundLabel,
      roundCount: row.roundCount,
      days: row.days,
      totalAmount: row.totalAmount,
      errors: row.errors,
    })),
    validCount: valid.length,
    totalAmount: valid.reduce((sum, row) => sum + row.totalAmount, 0),
  };
}
