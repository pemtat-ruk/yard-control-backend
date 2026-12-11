import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { LogFailure } from '../../common/error-log.interceptor.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentService, type PaymentView } from './payment.service.js';

@ApiTags('payment')
@Controller('payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Get(':id')
  @ApiOperation({
    summary: 'สถานะการชำระเงินและ QR (หน้าเว็บเรียกซ้ำเพื่อรอผล)',
  })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PaymentView> {
    return this.paymentService.getView(user, id);
  }

  @LogFailure({
    module: 'PAYMENT',
    functionName: 'SettlePayment',
    code: 'PAYMENT_FAILED',
    message: 'ระบบบันทึกการชำระเงินไม่สำเร็จ',
    referenceType: 'PAYMENT',
  })
  @Post(':id/mock-pay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'บันทึกว่าชำระสำเร็จ (PAYMENT_GATEWAY_MODE=mock บนเครื่องพัฒนา/เว็บเดโม หรือเมื่อเปิด PAYMENT_MANUAL_CONFIRM=true)',
  })
  mockPay(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PaymentView> {
    return this.paymentService.mockPay(user, id);
  }
}
