import { Module } from '@nestjs/common';
import { FineReportService } from './fine-report.service.js';
import { ReportController } from './report.controller.js';
import { ReportService } from './report.service.js';

@Module({
  controllers: [ReportController],
  providers: [ReportService, FineReportService],
})
export class ReportModule {}
