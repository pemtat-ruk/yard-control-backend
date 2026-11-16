import { Global, Module } from '@nestjs/common';
import { SlotStatusTransService } from './slot-status-trans.service.js';

// Global: งานเบื้องหลัง การตรวจหน้างาน และค่าปรับ บันทึกสถานะช่อง/งานตรวจผ่านบริการเดียวกัน
@Global()
@Module({
  providers: [SlotStatusTransService],
  exports: [SlotStatusTransService],
})
export class InspectionModule {}
