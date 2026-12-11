import { Module } from '@nestjs/common';
import { env } from '../../config/env.js';
import { CrmClient, MockCrmClient } from './crm.client.js';
import { DbCrmClient } from './crm-db.client.js';

@Module({
  // CRM_MODE=db อ่านฐานข้อมูล CRM ของตลาด (อ่านอย่างเดียว), mock = ตัวจำลองสำหรับเครื่องพัฒนา/ทดสอบ
  providers: [
    {
      provide: CrmClient,
      useClass: env.crmMode === 'db' ? DbCrmClient : MockCrmClient,
    },
  ],
  exports: [CrmClient],
})
export class CrmModule {}
