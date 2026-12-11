import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

const CUSTOMER_ID_MAX_LENGTH = 6;
const MAX_FINES = 200;
// Fine.Reason nvarchar(500)
const REASON_MAX_LENGTH = 500;

export class BlacklistTargetDto {
  @ApiProperty({ example: 'C00001' })
  @IsString()
  @MaxLength(CUSTOMER_ID_MAX_LENGTH)
  customerId: string;

  @ApiProperty({
    type: [Number],
    description:
      'ค่าปรับที่ผู้อนุมัติเห็นบนหน้าจอ (ID) — ใบที่เพิ่งออกใหม่ไม่ถูกอนุมัติไปด้วย',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FINES)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  fineIds: number[];
}

export class ReleaseBlacklistDto extends BlacklistTargetDto {
  @ApiProperty({ description: 'เหตุผลที่อนุมัติให้จองได้ทั้งที่ยังไม่ชำระ' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(REASON_MAX_LENGTH)
  reason: string;
}
