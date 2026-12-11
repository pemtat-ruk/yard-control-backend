import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { env } from '../../config/env.js';
import { CrmModule } from '../crm/crm.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { EndedSessions } from './ended-sessions.service.js';
import {
  HttpLineLoginClient,
  LineLoginClient,
  MockLineLoginClient,
} from './line-login.client.js';
import { LineLoginController } from './line-login.controller.js';

@Global()
@Module({
  imports: [CrmModule],
  controllers: [AuthController, LineLoginController],
  providers: [
    AuthService,
    EndedSessions,
    // LINE Login: ตัวจริงเมื่อตั้ง LINE_LOGIN_CHANNEL_ID, ตัวจำลองเฉพาะเครื่องที่ใช้ CRM จำลอง (ปิดอยู่ก็ไม่ถูกเรียก)
    {
      provide: LineLoginClient,
      useClass:
        env.lineLoginMode === 'line'
          ? HttpLineLoginClient
          : MockLineLoginClient,
    },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
