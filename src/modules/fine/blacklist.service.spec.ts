import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BlacklistService } from './blacklist.service.js';

describe('BlacklistService.release', () => {
  // ปิดชั่วคราวรอ SA: ต้องปฏิเสธก่อนแตะฐานข้อมูลหรือบันทึกประวัติ
  it('is turned off and changes nothing', async () => {
    const transaction = vi.fn();
    const record = vi.fn();
    const service = new BlacklistService(
      { $transaction: transaction } as unknown as PrismaService,
      { record } as unknown as AuditService,
    );
    await expect(
      service.release({ id: 'OP001' } as AuthUser, {
        customerId: 'C00001',
        fineIds: [1],
        reason: 'test',
      }),
    ).rejects.toMatchObject({ code: 'BLACKLIST_RELEASE_OFF' });
    expect(transaction).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});
