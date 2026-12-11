import { createSessionToken, verifySessionToken } from './session-token.js';

describe('session token', () => {
  const secret = 'a-test-secret-that-is-long-enough-123';
  const now = new Date('2026-10-09T03:00:00Z');
  const token = createSessionToken('E:IT001', secret, 8, now);

  it('returns the session while the token is valid', () => {
    expect(verifySessionToken(token, secret, now)).toMatchObject({
      subject: 'E:IT001',
      expiresAt: Date.parse('2026-10-09T11:00:00Z'),
    });
  });

  it('gives every sign-in its own session, even for the same user', () => {
    const other = createSessionToken('E:IT001', secret, 8, now);
    expect(verifySessionToken(other, secret, now)?.id).not.toBe(
      verifySessionToken(token, secret, now)?.id,
    );
  });

  it('rejects a token after it expires', () => {
    const later = new Date('2026-10-09T11:00:01Z');
    expect(verifySessionToken(token, secret, later)).toBeNull();
  });

  it('rejects a token signed with another secret or edited by the client', () => {
    expect(verifySessionToken(token, `${secret}x`, now)).toBeNull();
    const [, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ subject: 'E:CS001', expiresAt: now.getTime() + 1000 }),
    ).toString('base64url');
    expect(
      verifySessionToken(`${forged}.${signature}`, secret, now),
    ).toBeNull();
  });

  it('rejects missing or malformed tokens', () => {
    expect(verifySessionToken(undefined, secret, now)).toBeNull();
    expect(verifySessionToken('not-a-token', secret, now)).toBeNull();
  });
});
