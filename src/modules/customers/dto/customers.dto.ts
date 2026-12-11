import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const SEARCH_MAX_LENGTH = 50;
const PAGE_MAX = 10_000;
const CUSTOMER_TYPES = ['BUYER', 'GREEN_SHIRT'] as const;
const STATUSES = ['ACTIVE', 'INACTIVE'] as const;

export class CustomerFilterQueryDto {
  @ApiPropertyOptional({ description: 'รหัส ชื่อ เบอร์โทร หรือบัตรแรงงาน' })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_TYPES })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  type?: (typeof CUSTOMER_TYPES)[number];

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

export class ListCustomersQueryDto extends CustomerFilterQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_MAX)
  page?: number;
}
