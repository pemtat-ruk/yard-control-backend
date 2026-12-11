import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BlacklistService } from './blacklist.service.js';
import type { BlacklistEntry } from './domain/blacklist.js';
import {
  BlacklistTargetDto,
  ReleaseBlacklistDto,
} from './dto/blacklist.dto.js';

@ApiTags('fine')
@Controller('blacklist')
export class BlacklistController {
  constructor(private readonly blacklist: BlacklistService) {}

  @Get()
  @RequirePermission('BLACKLIST_VIEW', 'BLACKLIST_EDIT')
  @ApiOperation({
    summary: 'ลูกค้าที่ค้างค่าปรับ: ถูกปิดสิทธิ์จอง หรือได้รับอนุมัติให้จองได้',
  })
  list(): Promise<BlacklistEntry[]> {
    return this.blacklist.list();
  }

  @Post('release')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('BLACKLIST_EDIT')
  @ApiOperation({ summary: 'อนุมัติยกเลิก Blacklist (ต้องมีเหตุผล)' })
  release(
    @CurrentUser() user: AuthUser,
    @Body() dto: ReleaseBlacklistDto,
  ): Promise<BlacklistEntry[]> {
    return this.blacklist.release(user, dto);
  }

  @Post('block')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('BLACKLIST_EDIT')
  @ApiOperation({ summary: 'ปิดสิทธิ์จองอีกครั้ง' })
  block(
    @CurrentUser() user: AuthUser,
    @Body() dto: BlacklistTargetDto,
  ): Promise<BlacklistEntry[]> {
    return this.blacklist.block(user, dto);
  }
}
