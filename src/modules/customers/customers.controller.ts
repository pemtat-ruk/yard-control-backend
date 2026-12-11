import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  CustomersService,
  type CustomerAccount,
  type CustomerExport,
  type CustomerPage,
} from './customers.service.js';
import {
  CustomerFilterQueryDto,
  ListCustomersQueryDto,
} from './dto/customers.dto.js';

// แยก path จาก GET /customers (ค้นหาเพื่อจองแทน) ซึ่งใช้คนละสิทธิ์
@ApiTags('customers')
@Controller('customer-accounts')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermission('CUSTOMER_VIEW')
  @ApiOperation({ summary: 'รายชื่อผู้ขอใช้บริการ ทีละหน้า' })
  list(@Query() query: ListCustomersQueryDto): Promise<CustomerPage> {
    return this.customers.list(query);
  }

  @Get('export')
  @RequirePermission('CUSTOMER_EXPORT')
  @ApiOperation({ summary: 'ข้อมูลสำหรับส่งออก (ตามตัวกรอง บันทึกประวัติ)' })
  export(
    @CurrentUser() user: AuthUser,
    @Query() query: CustomerFilterQueryDto,
  ): Promise<CustomerExport> {
    return this.customers.export(user, query);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('CUSTOMER_EDIT')
  @ApiOperation({ summary: 'อัปเดตข้อมูลจาก CRM (อ่าน CRM อย่างเดียว)' })
  sync(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CustomerAccount> {
    return this.customers.syncFromCrm(user, id);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('CUSTOMER_EDIT')
  @ApiOperation({ summary: 'เปิดบัญชีที่ปิดไว้' })
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CustomerAccount> {
    return this.customers.setActive(user, id, true);
  }

  @Delete(':id')
  @RequirePermission('CUSTOMER_DELETE')
  @ApiOperation({ summary: 'ปิดบัญชี (ไม่ลบข้อมูล)' })
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CustomerAccount> {
    return this.customers.setActive(user, id, false);
  }
}
