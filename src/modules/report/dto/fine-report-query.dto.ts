import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaymentReportQueryDto } from './payment-report-query.dto.js';

const FINE_STATES = ['PAID', 'UNPAID', 'CANCELLED'] as const;
export type FineState = (typeof FINE_STATES)[number];
const CUSTOMER_TYPES = ['BUYER', 'GREEN_SHIRT'] as const;
const KEYWORD_MAX_LENGTH = 100;

// รายงานข้อมูลค่าปรับ: ช่วงเวลาที่บันทึกค่าปรับ
export class FineReportQueryDto extends PaymentReportQueryDto {
  @ApiPropertyOptional({ enum: FINE_STATES })
  @IsOptional()
  @IsIn(FINE_STATES)
  state?: FineState;

  @ApiPropertyOptional({ enum: CUSTOMER_TYPES })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  customerType?: (typeof CUSTOMER_TYPES)[number];

  @ApiPropertyOptional({ description: 'เลขที่ค่าปรับ เลขที่การจอง หรือชื่อ' })
  @IsOptional()
  @IsString()
  @MaxLength(KEYWORD_MAX_LENGTH)
  q?: string;
}
