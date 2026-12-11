import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsString,
  MaxLength,
} from 'class-validator';

const MAX_KEYS = 200;
const KEY_MAX_LENGTH = 40;

export class UpdateRolePermissionsDto {
  @ApiProperty({
    example: ['menu-2', 'action-1'],
    description: 'key ของสิทธิ์ทั้งหมดที่กลุ่มนี้ควรมีหลังบันทึก',
  })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_KEYS)
  @IsString({ each: true })
  @MaxLength(KEY_MAX_LENGTH, { each: true })
  keys: string[];
}
