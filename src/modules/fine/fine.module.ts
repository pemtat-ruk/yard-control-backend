import { Module } from '@nestjs/common';
import { PaymentModule } from '../payment/payment.module.js';
import { BlacklistController } from './blacklist.controller.js';
import { BlacklistService } from './blacklist.service.js';
import { FineController } from './fine.controller.js';
import { FineService } from './fine.service.js';

@Module({
  imports: [PaymentModule],
  controllers: [FineController, BlacklistController],
  providers: [FineService, BlacklistService],
})
export class FineModule {}
