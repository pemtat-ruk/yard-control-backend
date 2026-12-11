import { HttpStatus, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, throwError } from 'rxjs';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ApiException } from './api-exception.js';
import { ErrorLogInterceptor, LogFailure } from './error-log.interceptor.js';

class BookingController {
  @LogFailure({
    module: 'BOOKING',
    functionName: 'CreateBooking',
    code: 'BOOKING_FAILED',
    message: 'ระบบสร้างรายการจองไม่สำเร็จ',
    referenceType: 'BOOKING',
  })
  create(this: void) {}
  list(this: void) {}
}

async function failWith(
  error: unknown,
  handler: () => void = BookingController.prototype.create,
) {
  const rows: Record<string, unknown>[] = [];
  const prisma = {
    systemErrorLog: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        rows.push(data);
        return Promise.resolve(data);
      },
    },
  } as unknown as PrismaService;
  const context = {
    getHandler: () => handler,
    getClass: () => BookingController,
    switchToHttp: () => ({
      getRequest: () => ({
        params: {},
        body: { phone: '0800000001' },
        user: { id: 'C00001' },
      }),
    }),
  } as unknown as ExecutionContext;
  const result = new ErrorLogInterceptor(new Reflector(), prisma).intercept(
    context,
    { handle: () => throwError(() => error) },
  );
  // ผู้เรียกต้องได้ error เดิมเสมอ
  await expect(lastValueFrom(result)).rejects.toBe(error);
  return rows;
}

describe('ErrorLogInterceptor', () => {
  it('records unexpected errors with the code set for the endpoint', async () => {
    const [row] = await failWith(new Error('login failed for 0800000001'));
    expect(row).toMatchObject({
      errorLevel: 'ERROR',
      moduleName: 'BOOKING',
      functionName: 'CreateBooking',
      errorCode: 'BOOKING_FAILED',
      referenceType: 'BOOKING',
      referenceId: 'C00001',
      createdBy: 'C00001',
    });
  });

  it('never stores the raw error or the request body', async () => {
    const rows = await failWith(new Error('login failed for 0800000001'));
    expect(JSON.stringify(rows)).not.toContain('0800000001');
  });

  it('uses the controller and method names for other endpoints', async () => {
    const [row] = await failWith(
      new Error('x'),
      BookingController.prototype.list,
    );
    expect(row).toMatchObject({
      moduleName: 'BOOKING',
      functionName: 'list',
      errorCode: 'UNEXPECTED_ERROR',
    });
  });

  it('does not record errors the API answers on purpose', async () => {
    const conflict = new ApiException(
      HttpStatus.CONFLICT,
      'BOOKING_SLOT_TAKEN',
      'taken',
    );
    expect(await failWith(conflict)).toEqual([]);
  });
});
