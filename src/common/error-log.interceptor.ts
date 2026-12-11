import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { catchError, Observable, throwError } from 'rxjs';
import type { AuthenticatedRequest } from '../modules/auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { errorResponseOf } from './api-exception.filter.js';
import { recordSystemLog } from './system-error-log.js';

type FailureLog = {
  module: string;
  functionName: string;
  code: string;
  message: string;
  referenceType: string;
};

const FAILURE_LOG_KEY = 'failureLog';

// งานสำคัญที่ SA กำหนดรหัส error ไว้ (ตัวอย่าง SystemErrorLog พ.ย. 2569)
export const LogFailure = (entry: FailureLog) =>
  SetMetadata(FAILURE_LOG_KEY, entry);

const UNEXPECTED_CODE = 'UNEXPECTED_ERROR';
const UNEXPECTED_MESSAGE = 'ระบบทำรายการไม่สำเร็จ';

// เลขอ้างอิงจาก path (เช่น เลขที่การจอง) หรือ bookingId ใน body — ไม่เก็บ body ทั้งก้อน (ข้อมูลส่วนบุคคล)
function referenceOf(request: AuthenticatedRequest): string | undefined {
  const params: Record<string, unknown> = request.params;
  const body: unknown = request.body;
  if (typeof params.id === 'string') return params.id;
  if (
    typeof body === 'object' &&
    body !== null &&
    'bookingId' in body &&
    typeof body.bookingId === 'string'
  ) {
    return body.bookingId;
  }
  return request.user?.id;
}

// error ที่ระบบไม่คาดคิด (500) ของทุก endpoint → SystemErrorLog
// error ที่ตั้งใจตอบ (ช่องไม่ว่าง ไม่มีสิทธิ์ ฯลฯ) ไม่ใช่ความผิดพลาดของระบบ จึงไม่บันทึก
// ข้อความเป็นค่าคงที่ — รายละเอียดจริงอยู่ใน log ของเซิร์ฟเวอร์ เพราะข้อความจากฐานข้อมูลอาจมีข้อมูลลูกค้า
@Injectable()
export class ErrorLogInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const { status } = errorResponseOf(error);
        if (status === Number(HttpStatus.INTERNAL_SERVER_ERROR)) {
          this.record(context);
        }
        return throwError(() => error);
      }),
    );
  }

  // ไม่รอผล: ผู้ใช้ต้องได้คำตอบทันที แม้ฐานข้อมูลเป็นตัวที่ล่ม (recordSystemLog ไม่โยน error)
  private record(context: ExecutionContext): void {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const known = this.reflector.get<FailureLog | undefined>(
      FAILURE_LOG_KEY,
      context.getHandler(),
    );
    void recordSystemLog(this.prisma, {
      level: 'ERROR',
      module:
        known?.module ??
        context
          .getClass()
          .name.replace(/Controller$/, '')
          .toUpperCase(),
      functionName: known?.functionName ?? context.getHandler().name,
      code: known?.code ?? UNEXPECTED_CODE,
      message: known?.message ?? UNEXPECTED_MESSAGE,
      referenceType: known?.referenceType,
      referenceId: referenceOf(request),
      createdBy: request.user?.id,
    });
  }
}
