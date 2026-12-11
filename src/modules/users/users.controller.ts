import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  EmployeeSearchQueryDto,
  ListEmployeesQueryDto,
} from './dto/list-employees-query.dto.js';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto.js';
import { UpdateRolesDto } from './dto/update-roles.dto.js';
import { RoleMatrixService, type RoleMatrix } from './role-matrix.service.js';
import {
  UsersService,
  type EmployeeCounts,
  type EmployeeExport,
  type EmployeePage,
  type EmployeeView,
  type RoleView,
} from './users.service.js';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly roleMatrix: RoleMatrixService,
  ) {}

  @Get('roles')
  @RequirePermission('USER_VIEW')
  @ApiOperation({ summary: 'กลุ่มสิทธิ์ของพนักงานพร้อมสิทธิ์ของแต่ละกลุ่ม' })
  listRoles(): Promise<RoleView[]> {
    return this.usersService.listRoles();
  }

  @Get('role-matrix')
  @RequirePermission('ROLE_VIEW', 'ROLE_EDIT')
  @ApiOperation({ summary: 'Matrix สิทธิ์ตามกลุ่มผู้ใช้งาน' })
  getRoleMatrix(): Promise<RoleMatrix> {
    return this.roleMatrix.get();
  }

  @Put('roles/:id/permissions')
  @RequirePermission('ROLE_EDIT')
  @ApiOperation({ summary: 'กำหนดสิทธิ์ของกลุ่ม (แทนที่ทั้งหมด)' })
  updateRolePermissions(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRolePermissionsDto,
  ): Promise<RoleMatrix> {
    return this.roleMatrix.update(user, id, dto.keys);
  }

  @Get('employees')
  @RequirePermission('USER_VIEW')
  @ApiOperation({
    summary: 'พนักงานที่มีกลุ่มสิทธิ์ หรือพนักงานทั้งบริษัท (scope) ทีละหน้า',
  })
  listEmployees(@Query() query: ListEmployeesQueryDto): Promise<EmployeePage> {
    return this.usersService.listEmployees(query);
  }

  @Get('employees/count')
  @RequirePermission('USER_VIEW')
  @ApiOperation({ summary: 'จำนวนพนักงานที่ตรงคำค้น แยกตามกลุ่มสิทธิ์' })
  countEmployees(
    @Query() query: EmployeeSearchQueryDto,
  ): Promise<EmployeeCounts> {
    return this.usersService.countEmployees(query);
  }

  @Get('employees/export')
  @RequirePermission('USER_EXPORT')
  @ApiOperation({
    summary: 'พนักงานที่มีกลุ่มสิทธิ์ทั้งหมดสำหรับส่งออก (บันทึกประวัติ)',
  })
  exportEmployees(@CurrentUser() user: AuthUser): Promise<EmployeeExport> {
    return this.usersService.exportEmployees(user);
  }

  // เพิ่ม / แก้ / ลบผู้ใช้ใช้ endpoint เดียวกัน สิทธิ์ที่ต้องใช้ตรวจจากการเปลี่ยนแปลงจริง (domain/role-change.ts)
  @Put(':code/roles')
  @RequirePermission('USER_ADD', 'USER_EDIT', 'USER_DELETE')
  @ApiOperation({ summary: 'กำหนดกลุ่มสิทธิ์ของพนักงาน (ว่าง = ถอนทุกกลุ่ม)' })
  updateRoles(
    @CurrentUser() user: AuthUser,
    @Param('code') code: string,
    @Body() dto: UpdateRolesDto,
  ): Promise<EmployeeView> {
    return this.usersService.updateRoles(user, code, dto);
  }
}
