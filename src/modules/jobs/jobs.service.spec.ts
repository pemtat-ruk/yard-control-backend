import { vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { EventsService } from '../events/events.service.js';
import type { SlotStatusTransService } from '../inspection/slot-status-trans.service.js';
import type { RoundsService } from '../rounds/rounds.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import { JobsService } from './jobs.service.js';

function setup() {
  const rows: Record<string, unknown>[] = [];
  const prisma = {
    systemErrorLog: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        rows.push(data);
        return Promise.resolve(data);
      },
    },
  };
  const jobs = new JobsService(
    prisma as unknown as PrismaService,
    {} as SettingsService,
    {} as RoundsService,
    { slotsChanged: () => undefined } as unknown as EventsService,
    {} as SlotStatusTransService,
  );
  // รายละเอียด error ไปที่ log ของเซิร์ฟเวอร์ ไม่ต้องพิมพ์ในผลเทสต์
  vi.spyOn(jobs['logger'], 'error').mockImplementation(() => undefined);
  const steps = {
    expire: vi.spyOn(jobs, 'expirePayments').mockResolvedValue(0),
    release: vi.spyOn(jobs, 'cancelUnpaidHolds').mockResolvedValue(0),
    cancel: vi.spyOn(jobs, 'cancelOverdueDaily').mockResolvedValue(0),
    notify: vi.spyOn(jobs, 'notifyUsage').mockResolvedValue(0),
    track: vi.spyOn(jobs, 'trackSlotStatus').mockResolvedValue(0),
    remind: vi.spyOn(jobs, 'notifyPaymentDue').mockResolvedValue(0),
  };
  return { jobs, rows, steps };
}

describe('JobsService.runAll', () => {
  it('keeps running the other jobs when one fails', async () => {
    const { jobs, rows, steps } = setup();
    steps.expire.mockRejectedValue(new Error('phone 0800000001'));
    await jobs.runAll();
    expect(steps.track).toHaveBeenCalledOnce();
    expect(steps.remind).toHaveBeenCalledOnce();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      errorLevel: 'CRITICAL',
      functionName: 'ExpirePayments',
      errorCode: 'JOB_FAILED',
      createdBy: 'SYSTEM',
    });
    expect(JSON.stringify(rows)).not.toContain('0800000001');
  });

  it('tries again next time but records a repeated failure once', async () => {
    const { jobs, rows, steps } = setup();
    steps.expire.mockRejectedValue(new Error('still broken'));
    const now = new Date('2026-11-30T03:00:00.000Z');
    await jobs.runAll(now);
    // รอบถัดไปเรียก roundChanged ซึ่งอ่านตารางรอบ — ไม่เกี่ยวกับเทสต์นี้
    jobs['lastRunAt'] = undefined;
    await jobs.runAll(new Date(now.getTime() + 60_000));
    expect(steps.expire).toHaveBeenCalledTimes(2);
    expect(rows).toHaveLength(1);
  });
});
