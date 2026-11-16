import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { tap, type Observable } from 'rxjs';
import { EventsService } from './events.service.js';

@Injectable()
class PublishConfigInterceptor implements NestInterceptor {
  constructor(private readonly events: EventsService) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    // ส่งหลังบันทึกสำเร็จเท่านั้น
    return next.handle().pipe(tap(() => this.events.configChanged()));
  }
}

// ใส่ที่ endpoint ที่เปลี่ยนราคา ตารางรอบ หรือค่าตั้งระบบ: หน้าจองที่เปิดอยู่โหลดราคาและรอบใหม่ทันที
export const PublishesConfig = () => UseInterceptors(PublishConfigInterceptor);
