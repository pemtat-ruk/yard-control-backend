import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  CreateFineDto,
  FineFilterQueryDto,
  FineTargetDto,
  ListFinesQueryDto,
} from './dto/create-fine.dto.js';
import type { SlotsFine } from './domain/fine-amount.js';
import { FineService, type FineCounts, type FineView } from './fine.service.js';
import { PublishesSlots } from '../events/publishes-slots.js';

@ApiTags('fine')
@Controller('fines')
export class FineController {
  constructor(private readonly fineService: FineService) {}

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('SLOT_INSPECT')
  @ApiOperation({ summary: 'คำนวณค่าปรับจอดเกินเวลา ณ ตอนนี้ (ยังไม่บันทึก)' })
  quote(@Body() dto: FineTargetDto): Promise<SlotsFine> {
    return this.fineService.quote(dto);
  }

  @PublishesSlots()
  @Post()
  @RequirePermission('SLOT_INSPECT')
  @ApiOperation({ summary: 'บันทึกค่าปรับและสร้างรายการรอชำระ' })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateFineDto,
  ): Promise<{ fineId: number; paymentId: number; amount: number }> {
    return this.fineService.create(user, dto);
  }

  @Post(':id/payment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'รายการชำระของค่าปรับ: ออก QR ใหม่ถ้าของเดิมหมดอายุ',
  })
  renewPayment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ paymentId: number }> {
    return this.fineService.renewPayment(user, id);
  }

  @Get()
  @ApiOperation({ summary: 'รายการค่าปรับ: ของตนเอง หรือทั้งหมดสำหรับพนักงาน' })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListFinesQueryDto,
  ): Promise<FineView[]> {
    return this.fineService.list(user, query);
  }

  // ต้องอยู่ก่อน :id ไม่เช่นนั้น "count" จะถูกอ่านเป็น id
  @Get('count')
  @ApiOperation({
    summary: 'จำนวนค่าปรับที่ตรงตัวกรอง แยกชำระแล้ว/ค้างชำระ (ไม่ตัดหน้า)',
  })
  count(
    @CurrentUser() user: AuthUser,
    @Query() query: FineFilterQueryDto,
  ): Promise<FineCounts> {
    return this.fineService.count(user, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'ค่าปรับหนึ่งใบ (หน้าใบเสร็จ): ของตนเอง หรือทุกใบสำหรับพนักงาน',
  })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FineView> {
    return this.fineService.get(user, id);
  }
}
