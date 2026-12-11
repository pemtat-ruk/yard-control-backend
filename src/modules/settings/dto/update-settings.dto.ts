import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { NUMBER_LIMITS } from '../domain/settings.js';

export class UpdateSettingsDto {
  @ApiProperty({ example: 15, description: 'อายุ QR ชำระค่าจอง (นาที)' })
  @IsInt()
  @Min(NUMBER_LIMITS.qrTtlMinutes.min)
  @Max(NUMBER_LIMITS.qrTtlMinutes.max)
  qrTtlMinutes: number;

  @ApiProperty({ example: 7, description: 'ระยะเวลาชำระค่าปรับ (วัน)' })
  @IsInt()
  @Min(NUMBER_LIMITS.finePaymentDays.min)
  @Max(NUMBER_LIMITS.finePaymentDays.max)
  finePaymentDays: number;

  @ApiProperty({
    example: 15,
    description: 'ข้อ 4: แจ้งเตือนก่อนหมดเวลาจอด (นาที)',
  })
  @IsInt()
  @Min(NUMBER_LIMITS.notifyBeforeMinutes.min)
  @Max(NUMBER_LIMITS.notifyBeforeMinutes.max)
  notifyBeforeMinutes: number;

  @ApiProperty({
    example: 200,
    description: 'อัตราค่าปรับจอดเกินเวลา (บาทต่อรอบที่เกินต่อช่อง) — FineRate',
  })
  @IsInt()
  @Min(NUMBER_LIMITS.fineRatePerRound.min)
  @Max(NUMBER_LIMITS.fineRatePerRound.max)
  fineRatePerRound: number;
}
