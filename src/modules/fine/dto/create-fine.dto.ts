import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { DATE_PATTERN } from '../../../common/service-date.js';

const NOTE_MAX_LENGTH = 300;
const SEARCH_MAX_LENGTH = 50;

// ข้อ 5: ค่าปรับจอดเกินเวลา — ยอดเงินคำนวณที่ระบบจากเวลาที่เกิน (ไม่รับยอดจากผู้ตรวจสอบ)
// ค่าปรับ 1 ใบต่อ 1 ช่อง ตาม Data Dictionary (SA ยืนยัน 10 พ.ย. 2569)
export class FineTargetDto {
  @ApiProperty({ example: 'BK2026-11-0001', description: 'เลขที่ใบจอง' })
  @IsString()
  @MaxLength(14)
  bookingId: string;

  @ApiProperty({ description: 'ช่องที่จอดเกิน (ของการจองนี้)' })
  @IsInt()
  slotId: number;
}

export class CreateFineDto extends FineTargetDto {
  @ApiPropertyOptional({ description: 'หมายเหตุของผู้ตรวจสอบ (ถ้ามี)' })
  @IsOptional()
  @IsString()
  @MaxLength(NOTE_MAX_LENGTH)
  note?: string;
}

const CUSTOMER_TYPES = ['BUYER', 'GREEN_SHIRT'] as const;

// ตัวกรองที่ใช้ทั้งรายการและจำนวน — กรองที่ server จะได้ครบทุกใบ ไม่ใช่แค่หน้าที่โหลดแล้ว
export class FineFilterQueryDto {
  @ApiPropertyOptional({
    description: 'ค้นจากเลขที่ค่าปรับ เลขที่การจอง ชื่อลูกค้า หรือรหัสช่อง',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_TYPES })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  customerType?: (typeof CUSTOMER_TYPES)[number];

  @ApiPropertyOptional({
    description: 'วันที่บันทึกตั้งแต่ (YYYY-MM-DD เวลาไทย)',
  })
  @IsOptional()
  @Matches(DATE_PATTERN)
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'วันที่บันทึกถึง (YYYY-MM-DD เวลาไทย)' })
  @IsOptional()
  @Matches(DATE_PATTERN)
  @IsISO8601({ strict: true })
  to?: string;
}

// รายการค่าปรับทีละหน้า (โหลดต่อด้วย before); unpaid = เฉพาะที่ยังไม่ชำระ ครบทุกใบ ไม่ตัดหน้า (ใช้ปิดสิทธิ์จอง)
// paid = เฉพาะที่ชำระแล้ว (ทีละหน้า)
export class ListFinesQueryDto extends FineFilterQueryDto {
  @ApiPropertyOptional({
    description: 'โหลดต่อ: เฉพาะค่าปรับที่ id น้อยกว่านี้',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @ApiPropertyOptional({ description: 'true = เฉพาะที่ยังไม่ชำระ' })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  unpaid?: boolean;

  @ApiPropertyOptional({ description: 'true = เฉพาะที่ชำระแล้ว' })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  paid?: boolean;
}
