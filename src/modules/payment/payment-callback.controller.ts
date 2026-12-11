import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiExcludeController } from '@nestjs/swagger';
import { ApiException } from '../../common/api-exception.js';
import { env } from '../../config/env.js';
import { Public } from '../auth/auth.decorators.js';
import { sameSecret } from './domain/kbank-qr.js';
import { PaymentService } from './payment.service.js';

// ระบบ Ewallet ส่งผลการจ่ายทีละรายการ — กันการยิงรัว (ไม่มีบัญชีให้นับต่อคน จึงนับต่อ IP)
const CALLBACK_LIMIT = { default: { limit: 120, ttl: 60_000 } };

// CallbackQRPayment: ระบบ Ewallet ของตลาดแจ้งผลการจ่าย QR ของกสิกร
// เอกสารไม่มีลายเซ็นหรือการยืนยันตัว จึงกันด้วย token ลับใน URL + ตรวจ partnerId + ตรวจยอดกับรายการของเราเอง
// (ยังปลอมได้ถ้า URL หลุด — ห้ามเปิดใช้กับลูกค้าจริงจนกว่าผู้ดูแล Gateway จะมีวิธียืนยันว่ามาจากเขา)
@ApiExcludeController()
@Controller('payments/gateway')
export class PaymentCallbackController {
  constructor(private readonly paymentService: PaymentService) {}

  @Public()
  @Throttle(CALLBACK_LIMIT)
  @Post('callback/:token')
  @HttpCode(HttpStatus.OK)
  async callback(
    @Param('token') token: string,
    // รับทั้งก้อนแล้วอ่านเฉพาะช่องที่ใช้ (Gateway ส่งช่องอื่นมาด้วย เช่น เลขบัตร ซึ่งไม่เก็บ)
    @Body() body: unknown,
  ): Promise<{ received: true }> {
    // ปิดอยู่ หรือ token ไม่ตรง = ตอบเหมือนไม่มี endpoint นี้
    if (
      env.paymentGatewayMode !== 'kbank' ||
      !sameSecret(token, env.paymentCallbackToken ?? '')
    ) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'RECORD_NOT_FOUND',
        'Not found',
      );
    }
    await this.paymentService.receiveGatewayCallback(body);
    return { received: true };
  }
}
