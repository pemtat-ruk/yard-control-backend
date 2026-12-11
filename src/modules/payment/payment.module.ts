import { Module } from '@nestjs/common';
import { env } from '../../config/env.js';
import {
  KbankQrGateway,
  MockPaymentGateway,
  PaymentGateway,
} from './payment-gateway.js';
import { PaymentCallbackController } from './payment-callback.controller.js';
import { PaymentController } from './payment.controller.js';
import { PaymentService } from './payment.service.js';

@Module({
  controllers: [PaymentController, PaymentCallbackController],
  providers: [
    PaymentService,
    {
      provide: PaymentGateway,
      useClass:
        env.paymentGatewayMode === 'kbank'
          ? KbankQrGateway
          : MockPaymentGateway,
    },
  ],
  exports: [PaymentService],
})
export class PaymentModule {}
