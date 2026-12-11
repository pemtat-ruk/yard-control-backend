import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { LogFailure } from '../../common/error-log.interceptor.js';
import { CurrentUser, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  BookingImportService,
  type ImportedBooking,
  type ImportHistoryItem,
  type ImportPreview,
  type ImportResult,
} from './booking-import.service.js';
import {
  ImportBookingsDto,
  ImportFormQueryDto,
} from './dto/import-bookings.dto.js';
import { ImportFormService, type ImportForm } from './import-form.service.js';
import { PublishesSlots } from '../events/publishes-slots.js';

// ข้อ 2: นำข้อมูลจองช่องจอดของลูกค้าประจำ (ฝ่ายบริการลูกค้า)
@ApiTags('booking')
@RequirePermission('BOOKING_IMPORT_LONG_TERM')
@Controller('bookings/import')
export class BookingImportController {
  constructor(
    private readonly importService: BookingImportService,
    private readonly formService: ImportFormService,
  ) {}

  // มีข้อมูลส่วนบุคคลทั้งรายชื่อ: ห้ามเบราว์เซอร์หรือ proxy เก็บไว้
  @Get('form')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'ข้อมูลในแบบฟอร์มนำเข้า: ลูกค้าจาก CRM ลาน ช่อง และรอบ (บันทึกประวัติทุกครั้ง)',
  })
  form(
    @CurrentUser() user: AuthUser,
    @Query() query: ImportFormQueryDto,
  ): Promise<ImportForm> {
    return this.formService.get(user, query.userType);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ตรวจไฟล์นำเข้ารายแถวโดยยังไม่บันทึก' })
  preview(
    @CurrentUser() user: AuthUser,
    @Body() dto: ImportBookingsDto,
  ): Promise<ImportPreview> {
    return this.importService.preview(user, dto.csv);
  }

  @LogFailure({
    module: 'IMPORT',
    functionName: 'ImportBookings',
    code: 'IMPORT_FAILED',
    message: 'ระบบนำเข้าข้อมูลจองไม่สำเร็จ',
    referenceType: 'IMPORT_FILE',
  })
  @PublishesSlots()
  @Post()
  @ApiOperation({ summary: 'นำเข้าทั้งไฟล์ (ทุกแถวต้องผ่าน)' })
  commit(
    @CurrentUser() user: AuthUser,
    @Body() dto: ImportBookingsDto,
  ): Promise<ImportResult> {
    return this.importService.commit(user, dto);
  }

  @Get('history')
  @ApiOperation({ summary: 'รายการไฟล์ที่นำเข้าแล้ว (ใคร เมื่อไร กี่รายการ)' })
  history(): Promise<ImportHistoryItem[]> {
    return this.importService.history();
  }

  @Get('history/:id')
  @ApiOperation({
    summary: 'การจองที่สร้างจากไฟล์ที่นำเข้าหนึ่งครั้ง พร้อมสถานะปัจจุบัน',
  })
  historyDetail(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ImportedBooking[]> {
    return this.importService.historyDetail(id);
  }
}
