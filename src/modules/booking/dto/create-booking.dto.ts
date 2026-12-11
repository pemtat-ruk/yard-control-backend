import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { DATE_PATTERN } from '../../../common/service-date.js';
import type { PaymentPlan } from '../../payment/domain/schedule.js';

const PAYMENT_PLANS: PaymentPlan[] = ['FULL', 'DAILY'];
// ชื่อลาน (Parking.ParkingName nvarchar(500))
const LOT_NAME_MAX_LENGTH = 500;
const MAX_SLOTS_PER_BOOKING = 50;
const MAX_DAYS_PER_PAYMENT = 366;
const SEARCH_MAX_LENGTH = 50;

const CUS_ID_MAX_LENGTH = 6;
export const BOOKING_NO_MAX_LENGTH = 14;

export class CreateBookingDto {
  @ApiProperty({ example: '2026-09-01', description: 'วันบริการแรก' })
  @Matches(DATE_PATTERN)
  startDate: string;

  @ApiProperty({ example: '2026-09-30', description: 'วันบริการสุดท้าย' })
  @Matches(DATE_PATTERN)
  endDate: string;

  @ApiProperty({ example: 0, description: '0 = 07:01, 1 = 11:01, ...' })
  @IsInt()
  @Min(0)
  startRound: number;

  @ApiProperty({ example: 1, description: 'จำนวนรอบต่อวัน (รอบละ 4 ชม.)' })
  @IsInt()
  @Min(1)
  roundCount: number;

  @ApiPropertyOptional({
    type: [String],
    example: ['2026-09-02'],
    description:
      'วันในช่วงที่ไม่ต้องการจอง (อยู่ระหว่างวันแรกกับวันสุดท้ายเท่านั้น)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_DAYS_PER_PAYMENT)
  @ArrayUnique()
  @Matches(DATE_PATTERN, { each: true })
  skipDates?: string[];

  @ApiProperty({ type: [Number], description: 'ช่องจอดที่จอง' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SLOTS_PER_BOOKING)
  @ArrayUnique()
  @IsInt({ each: true })
  slotIds: number[];

  @ApiProperty({ enum: PAYMENT_PLANS })
  @IsIn(PAYMENT_PLANS)
  plan: PaymentPlan;

  @ApiPropertyOptional({
    description: 'ฝ่ายบริการลูกค้าจองแทน: รหัสผู้ขอใช้บริการ (CusId)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(CUS_ID_MAX_LENGTH)
  customerId?: string;

  @ApiPropertyOptional({
    description:
      'ยอดรวมที่ผู้ใช้เห็นตอนกดยืนยัน — ราคาเปลี่ยนก่อนยืนยันจะได้ PRICE_CHANGED แทนการเก็บยอดใหม่เงียบๆ',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  expectedTotal?: number;
}

// ข้อ 6.1: ชำระค่าบริการรายวันของการจองแบบวันต่อวัน (หลายวันในครั้งเดียวได้)
export class PayDaysDto {
  @ApiProperty({ type: [String], example: ['2026-09-02', '2026-09-03'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DAYS_PER_PAYMENT)
  @ArrayUnique()
  @Matches(DATE_PATTERN, { each: true })
  dates: string[];
}

export class SearchQueryDto {
  @ApiPropertyOptional({ description: 'คำค้น' })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

// ALL = ทุกรายการ ทีละหน้า; PENDING = ยังต้องชำระ; ACTIVE = ยังไม่จบ (รอชำระ/ยืนยันแล้ว และยังไม่เลยวันสุดท้าย)
// ENDED = ใช้บริการจบแล้ว (ไม่รวมที่จบในวันนี้ ซึ่งอยู่ใน ACTIVE); CANCELLED = ยกเลิก — สองแบบนี้ทีละหน้าเหมือน ALL
// PENDING / ACTIVE ส่งครบทุกรายการ ไม่ตัดหน้า — หน้ารอชำระ หน้าแรก และปฏิทินต้องไม่พลาดการจองเก่าที่ยังใช้อยู่
export const BOOKING_SCOPES = [
  'ALL',
  'PENDING',
  'ACTIVE',
  'ENDED',
  'CANCELLED',
] as const;
export type BookingScope = (typeof BOOKING_SCOPES)[number];

// ตัวกรองที่ใช้ทั้งรายการและจำนวนรวม — กรองที่ server จะได้ครบทุกรายการ ไม่ใช่แค่หน้าที่โหลดแล้ว
export class BookingFilterQueryDto extends SearchQueryDto {
  @ApiPropertyOptional({
    description: 'ชื่อลาน เช่น อาคารจอด 5 — เฉพาะการจองที่มีช่องในลานนี้',
  })
  @IsOptional()
  @IsString()
  @MaxLength(LOT_NAME_MAX_LENGTH)
  lot?: string;

  @ApiPropertyOptional({ enum: PAYMENT_PLANS })
  @IsOptional()
  @IsIn(PAYMENT_PLANS)
  plan?: PaymentPlan;
}

export class ListBookingsQueryDto extends BookingFilterQueryDto {
  @ApiPropertyOptional({ enum: BOOKING_SCOPES, default: 'ALL' })
  @IsOptional()
  @IsIn(BOOKING_SCOPES)
  scope?: BookingScope;

  @ApiPropertyOptional({
    description:
      'โหลดต่อ (scope ALL, ENDED, CANCELLED): เฉพาะการจองที่เลขที่น้อยกว่านี้ — ส่งเลขที่ของรายการสุดท้ายที่มีอยู่',
  })
  @IsOptional()
  @IsString()
  @MaxLength(BOOKING_NO_MAX_LENGTH)
  before?: string;
}
