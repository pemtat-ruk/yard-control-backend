import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../auth/auth.decorators.js';
import { BookingReportQueryDto } from './dto/booking-report-query.dto.js';
import { FineReportQueryDto } from './dto/fine-report-query.dto.js';
import { PaymentReportQueryDto } from './dto/payment-report-query.dto.js';
import { FineReportService, type FineReport } from './fine-report.service.js';
import {
  ReportService,
  type BookingReport,
  type Dashboard,
  type PaymentItems,
  type PaymentReport,
} from './report.service.js';

// แต่ละรายงานเป็นคนละสิทธิ์ตาม Master data ของ SA
@ApiTags('report')
@Controller('reports')
export class ReportController {
  constructor(
    private readonly reportService: ReportService,
    private readonly fineReport: FineReportService,
  ) {}

  @Get('fines')
  @RequirePermission('REPORT_FINE_VIEW')
  @ApiOperation({ summary: 'รายงานข้อมูลค่าปรับตามช่วงเวลาที่บันทึก' })
  fines(@Query() query: FineReportQueryDto): Promise<FineReport> {
    return this.fineReport.report(query);
  }

  @Get('payments')
  @RequirePermission('REPORT_PAYMENT_VIEW')
  @ApiOperation({ summary: 'สรุปยอดชำระค่าบริการและค่าปรับตามช่วงวันเวลา' })
  payments(@Query() query: PaymentReportQueryDto): Promise<PaymentReport> {
    return this.reportService.paymentSummary(query);
  }

  @Get('payments/items')
  @RequirePermission('REPORT_PAYMENT_VIEW')
  @ApiOperation({
    summary: 'รายการชำระสำเร็จทีละรายการในช่วงวันเวลา (ตรวจยอดปิดวัน)',
  })
  paymentItems(@Query() query: PaymentReportQueryDto): Promise<PaymentItems> {
    return this.reportService.paymentItems(query);
  }

  @Get('bookings')
  @RequirePermission('REPORT_BOOKING_VIEW')
  @ApiOperation({ summary: 'รายการจองพร้อมสถานะการชำระ กรองได้หลายเงื่อนไข' })
  bookings(@Query() query: BookingReportQueryDto): Promise<BookingReport> {
    return this.reportService.bookingReport(query);
  }

  @Get('dashboard')
  @RequirePermission('DASHBOARD_VIEW')
  @ApiOperation({ summary: 'ภาพรวมการจอง การชำระเงิน และการใช้ลานจอด' })
  dashboard(@Query() query: BookingReportQueryDto): Promise<Dashboard> {
    return this.reportService.dashboard(query);
  }
}
