import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PushEndpointDto, SavePushSubscriptionDto } from './push.dto.js';
import { PushService } from './push.service.js';

@ApiTags('notification')
@Controller('notifications/push')
export class PushController {
  constructor(private readonly pushService: PushService) {}

  @Get('key')
  @ApiOperation({ summary: 'กุญแจสาธารณะสำหรับสมัครแจ้งเตือนถึงเครื่อง (null = ระบบยังไม่เปิด)' })
  key(): { publicKey: string | null } {
    return { publicKey: this.pushService.publicKey() };
  }

  @Post('subscriptions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'บันทึกเครื่องนี้ให้รับแจ้งเตือน' })
  save(
    @CurrentUser() user: AuthUser,
    @Body() body: SavePushSubscriptionDto,
  ): Promise<void> {
    return this.pushService.save(user, {
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
    });
  }

  @Post('subscriptions/remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'เลิกส่งแจ้งเตือนถึงเครื่องนี้ (ออกจากระบบ)' })
  remove(
    @CurrentUser() user: AuthUser,
    @Body() body: PushEndpointDto,
  ): Promise<void> {
    return this.pushService.remove(user, body.endpoint);
  }
}
