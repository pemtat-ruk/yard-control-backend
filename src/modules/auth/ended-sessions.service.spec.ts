import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditEntry, AuditService } from '../audit/audit.service.js';
import type { Session } from './domain/session-token.js';
import { EndedSessions } from './ended-sessions.service.js';

const NOW = new Date('2026-12-01T03:00:00Z');
const SESSION: Session = {
  id: 's1',
  subject: 'E:IT001',
  expiresAt: NOW.getTime() + 60_000,
};

function setup(saved: { newValue: string | null }[] = []) {
  const record = vi.fn((_entry: AuditEntry) => Promise.resolve());
  const sessions = new EndedSessions(
    {
      auditLog: { findMany: () => Promise.resolve(saved) },
    } as unknown as PrismaService,
    { record } as unknown as AuditService,
  );
  return { sessions, record };
}

describe('sessions that were signed out', () => {
  it('ends only that session and records it once', async () => {
    const { sessions, record } = setup();
    await sessions.end(SESSION, NOW);
    await sessions.end(SESSION, NOW);
    expect(sessions.has('s1')).toBe(true);
    expect(sessions.has('s2')).toBe(false);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({
      actor: 'IT001',
      action: 'LOGOUT',
      detail: { sessionId: 's1' },
    });
  });

  it('remembers them after the server restarts', async () => {
    const { sessions } = setup([
      { newValue: JSON.stringify({ sessionId: 'old' }) },
      { newValue: null },
    ]);
    await sessions.onModuleInit(NOW);
    expect(sessions.has('old')).toBe(true);
  });

  it('still ends the session when the history cannot be saved', async () => {
    const { sessions, record } = setup();
    record.mockRejectedValue(new Error('database is down'));
    await expect(sessions.end(SESSION, NOW)).rejects.toThrow();
    expect(sessions.has('s1')).toBe(true);
  });

  it('forgets a session once its token has expired by itself', async () => {
    const { sessions } = setup();
    await sessions.end(SESSION, NOW);
    await sessions.end(
      { ...SESSION, id: 's2', expiresAt: SESSION.expiresAt + 60_000 },
      new Date(SESSION.expiresAt),
    );
    expect(sessions.has('s1')).toBe(false);
    expect(sessions.has('s2')).toBe(true);
  });
});
