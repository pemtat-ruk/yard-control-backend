import {
  authorizeUrl,
  codeChallenge,
  isLineUserId,
  langOf,
  LINE_STATE_TTL_MS,
  newLineState,
  openLineState,
  sameState,
  sealLineState,
} from './line-login.js';

const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const NOW = new Date('2026-12-02T03:00:00Z');

describe('line login state', () => {
  it('opens what it sealed', () => {
    const state = newLineState('en', NOW);
    expect(openLineState(sealLineState(state, SECRET), SECRET, NOW)).toEqual(
      state,
    );
  });

  it('makes a fresh state, nonce and verifier every time', () => {
    const a = newLineState('th', NOW);
    const b = newLineState('th', NOW);
    expect(a.state).not.toBe(b.state);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
  });

  it('refuses a changed, re-signed or expired value', () => {
    const sealed = sealLineState(newLineState('th', NOW), SECRET);
    const [body, signature] = sealed.split('.');
    const changed = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body, 'base64url').toString()),
        lang: 'en',
      }),
    ).toString('base64url');
    expect(openLineState(`${changed}.${signature}`, SECRET, NOW)).toBeNull();
    expect(
      openLineState(sealed, 'another-secret-of-enough-length-x', NOW),
    ).toBeNull();
    expect(
      openLineState(
        sealed,
        SECRET,
        new Date(NOW.getTime() + LINE_STATE_TTL_MS),
      ),
    ).toBeNull();
    expect(openLineState(undefined, SECRET, NOW)).toBeNull();
    expect(openLineState('a.b.c', SECRET, NOW)).toBeNull();
    expect(openLineState('not-json.x', SECRET, NOW)).toBeNull();
  });

  it('compares the returned state exactly', () => {
    expect(sameState('abc', 'abc')).toBe(true);
    expect(sameState('abc', 'abd')).toBe(false);
    expect(sameState('abc', 'ab')).toBe(false);
    expect(sameState('abc', undefined)).toBe(false);
    expect(sameState('abc', ['abc'])).toBe(false);
  });
});

describe('line login request', () => {
  it('asks LINE for openid and profile only, with PKCE and the add-friend option', () => {
    const state = newLineState('th', NOW);
    const url = new URL(
      authorizeUrl({
        channelId: '1234567890',
        callbackUrl: 'http://localhost:4000/api/v1/auth/line/callback',
        state,
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://access.line.me/oauth2/v2.1/authorize',
    );
    const params = Object.fromEntries(url.searchParams);
    expect(params).toEqual({
      response_type: 'code',
      client_id: '1234567890',
      redirect_uri: 'http://localhost:4000/api/v1/auth/line/callback',
      state: state.state,
      scope: 'openid profile',
      nonce: state.nonce,
      bot_prompt: 'normal',
      code_challenge: codeChallenge(state.verifier),
      code_challenge_method: 'S256',
      ui_locales: 'th',
    });
  });

  it('makes the S256 challenge from the verifier (RFC 7636 example)', () => {
    expect(codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('accepts only the two site languages', () => {
    expect(langOf('en')).toBe('en');
    expect(langOf('fr')).toBe('th');
    expect(langOf(undefined)).toBe('th');
  });

  it('recognises a LINE user id', () => {
    expect(isLineUserId(`U${'a1'.repeat(16)}`)).toBe(true);
    expect(isLineUserId(`U${'G1'.repeat(16)}`)).toBe(false);
    expect(isLineUserId(`U${'a'.repeat(31)}`)).toBe(false);
    expect(isLineUserId('0800000001')).toBe(false);
  });
});
