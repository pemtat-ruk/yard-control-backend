import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { BookingImportController } from './booking-import.controller.js';
import { BookingImportService } from './booking-import.service.js';
import { BookingController } from './booking.controller.js';
import { ImportFormService } from './import-form.service.js';
import { BookingService } from './booking.service.js';

@Module({
  imports: [PricingModule, PaymentModule, CrmModule],
  // import controller ก่อน: path bookings/import ต้องไม่ถูกจับเป็น bookings/:id
  controllers: [BookingImportController, BookingController],
  providers: [BookingService, BookingImportService, ImportFormService],
})
export class BookingModule {}
