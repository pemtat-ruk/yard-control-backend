import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// แบบฟอร์มของ SA ไม่เกิน 1,000 แถว (app.setup.ts ตั้งขนาดคำขอไว้ 2 MB)
const CSV_MAX_LENGTH = 400_000;
const FILE_NAME_MAX_LENGTH = 200;
// ใช้แสดงผลเท่านั้น (ImportFile.FileSize) ไม่ได้ใช้ตัดสินอะไร
const FILE_SIZE_MAX = 50 * 1024 * 1024;

const CUSTOMER_TYPES = ['BUYER', 'GREEN_SHIRT'] as const;

export class ImportFormQueryDto {
  @ApiProperty({ enum: CUSTOMER_TYPES })
  @IsIn(CUSTOMER_TYPES)
  userType: (typeof CUSTOMER_TYPES)[number];
}

export class ImportBookingsDto {
  @ApiProperty({
    description:
      'เนื้อหาไฟล์เป็น CSV: แบบฟอร์มผู้ซื้อ/แรงงานของ SA (1 แถว = 1 วัน 1 ช่อง 1 รอบ) หรือแบบเดิม',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CSV_MAX_LENGTH)
  csv: string;

  // ชื่อไฟล์ที่ผู้ใช้เลือก ใช้แสดงในรายการที่นำเข้า (Screen Design "รายการที่นำเข้า")
  @ApiPropertyOptional({ example: 'regular-customers-nov.csv' })
  @IsOptional()
  @IsString()
  @MaxLength(FILE_NAME_MAX_LENGTH)
  fileName?: string;

  @ApiPropertyOptional({ description: 'ขนาดไฟล์ที่ผู้ใช้เลือก (ไบต์)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(FILE_SIZE_MAX)
  fileSize?: number;
}
