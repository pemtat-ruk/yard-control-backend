import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { loadPeople } from '../../common/people.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { customerName, userTypeOf } from '../auth/domain/customer.js';
import type { UserType } from '../auth/domain/permissions.js';
import { dbSlotLabel, SLOT_WITH_LOT } from '../yard/domain/slot-label.js';
import { fineState, fineTotals, type FineTotals } from './domain/fine-state.js';
import type {
  FineReportQueryDto,
  FineState,
} from './dto/fine-report-query.dto.js';
import { assertRange, REPORT_ROW_LIMIT } from './report-range.js';

export type FineReportRow = {
  id: number;
  fineNo: string;
  createdAt: string;
  customerName: string;
  customerType: UserType;
  bookingNo: string | null;
  slot: string;
  overtimeMinutes: number | null;
  amount: number;
  state: FineState;
  paidAt: string | null;
  inspectorName: string;
};

export type FineReport = {
  rows: FineReportRow[];
  truncated: boolean;
  totals: FineTotals;
};

const STATE_WHERE: Record<FineState, Prisma.FineWhereInput> = {
  PAID: { paymentStatus: 'P' },
  CANCELLED: { OR: [{ paymentStatus: 'C' }, { isActive: false }] },
  UNPAID: { isActive: true, paymentStatus: { notIn: ['P', 'C'] } },
};
const LABOR = 'Labor';

// รายงานข้อมูลค่าปรับ (เมนูย่อยที่ 3 ของรายงาน) — ใหม่สุดก่อน
@Injectable()
export class FineReportService {
  constructor(private readonly prisma: PrismaService) {}

  async report(query: FineReportQueryDto): Promise<FineReport> {
    const { from, to } = assertRange(query.from, query.to);
    const keyword = query.q?.trim();
    const customer = (
      where: Prisma.CRMCustomerWhereInput,
    ): Prisma.FineWhereInput => ({ booking: { customer: where } });
    const found = await this.prisma.fine.findMany({
      where: {
        AND: [
          { createdDate: { gte: from, lte: to } },
          query.state ? STATE_WHERE[query.state] : {},
          query.customerType === 'GREEN_SHIRT'
            ? customer({ cusType: LABOR })
            : {},
          query.customerType === 'BUYER'
            ? customer({ OR: [{ cusType: null }, { NOT: { cusType: LABOR } }] })
            : {},
          keyword
            ? {
                OR: [
                  { fineNo: { contains: keyword } },
                  { bookingNo: { contains: keyword } },
                  customer({ firstName: { contains: keyword } }),
                  customer({ lastName: { contains: keyword } }),
                ],
              }
            : {},
        ],
      },
      include: {
        detail: { select: { slot: { select: SLOT_WITH_LOT } } },
        booking: {
          select: {
            customer: {
              select: { cusType: true, firstName: true, lastName: true },
            },
          },
        },
      },
      orderBy: { id: 'desc' },
      take: REPORT_ROW_LIMIT + 1,
    });
    const fines = found.slice(0, REPORT_ROW_LIMIT);
    // เวลาที่ชำระอยู่ในธุรกรรม (TransID = FineNo ไม่มี FK)
    const [payments, people] = await Promise.all([
      this.prisma.paymentTransaction.findMany({
        where: {
          purpose: 'FINE',
          status: 'PAID',
          transId: { in: fines.map((fine) => fine.fineNo) },
        },
        select: { transId: true, paidAt: true },
      }),
      loadPeople(
        this.prisma,
        fines.map((fine) => fine.createdBy),
      ),
    ]);
    const paidAtOf = new Map(
      payments.map((payment) => [payment.transId, payment.paidAt]),
    );
    const rows = fines.map((fine): FineReportRow => {
      const owner = fine.booking?.customer;
      return {
        id: Number(fine.id),
        fineNo: fine.fineNo,
        createdAt: fine.createdDate.toISOString(),
        customerName: owner ? customerName(owner) : '',
        customerType: userTypeOf(owner?.cusType ?? null),
        bookingNo: fine.bookingNo,
        slot: dbSlotLabel(fine.detail.slot),
        overtimeMinutes: fine.overtimeMinute,
        amount: Number(fine.amount),
        state: fineState(fine),
        paidAt: paidAtOf.get(fine.fineNo)?.toISOString() ?? null,
        inspectorName:
          people.get(fine.createdBy)?.name.trim() ?? fine.createdBy,
      };
    });
    return {
      rows,
      truncated: found.length > REPORT_ROW_LIMIT,
      totals: fineTotals(rows),
    };
  }
}
