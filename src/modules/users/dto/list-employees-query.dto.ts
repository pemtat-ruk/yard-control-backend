import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const SEARCH_MAX_LENGTH = 100;
const DEPARTMENT_MAX_LENGTH = 255; // ความยาวของ DeptName
const MAX_PAGE = 100_000;
// WITH_ROLE = มีกลุ่มสิทธิ์แล้ว; ALL = พนักงานทั้งบริษัท (ทุกสถานะ)
export const EMPLOYEE_SCOPES = ['WITH_ROLE', 'ALL'] as const;
export type EmployeeScope = (typeof EMPLOYEE_SCOPES)[number];
// ACTIVE = ใช้ระบบได้ (auth/domain/employee-status.ts)
export const EMPLOYEE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
// พนักงานที่ยังไม่มีกลุ่มสิทธิ์ (มีเฉพาะใน scope ALL)
export const NO_ROLE = 'NONE';

export class EmployeeSearchQueryDto {
  @ApiPropertyOptional({
    description: 'ชื่อหรือรหัสพนักงาน ค้นภายใน scope',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;

  @ApiPropertyOptional({
    enum: EMPLOYEE_SCOPES,
    description: 'ไม่ส่ง = WITH_ROLE',
  })
  @IsOptional()
  @IsIn(EMPLOYEE_SCOPES)
  scope?: EmployeeScope;

  @ApiPropertyOptional({ description: 'ชื่อฝ่าย (DeptName)' })
  @IsOptional()
  @IsString()
  @MaxLength(DEPARTMENT_MAX_LENGTH)
  department?: string;

  @ApiPropertyOptional({ enum: EMPLOYEE_STATUSES })
  @IsOptional()
  @IsIn(EMPLOYEE_STATUSES)
  status?: EmployeeStatus;
}

export class ListEmployeesQueryDto extends EmployeeSearchQueryDto {
  @ApiPropertyOptional({
    description: 'RoleID หรือ NONE (ยังไม่มีกลุ่มสิทธิ์)',
  })
  @IsOptional()
  @Matches(/^(NONE|[1-9]\d{0,8})$/)
  role?: string;

  @ApiPropertyOptional({ description: 'หน้าที่ต้องการ เริ่มที่ 1' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page?: number;
}
