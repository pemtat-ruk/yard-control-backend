import { loadEnv } from './env.js';

const PRODUCTION = {
  NODE_ENV: 'production',
  WEB_ORIGIN: 'https://ycs.example',
  DATABASE_URL: 'sqlserver://db:1433;database=ycs',
  AUTH_SECRET: 'a-production-secret-of-at-least-32-chars',
};
const REAL_CRM = {
  CRM_MODE: 'db',
  CRM_DATABASE_URL: 'sqlserver://crm:1433;database=CRM',
};

describe('environment', () => {
  it('falls back to development defaults when nothing is set', () => {
    const env = loadEnv({});
    expect(env.port).toBe(4000);
    expect(env.webOrigins).toEqual(['http://localhost:3000']);
    expect(env.isProduction).toBe(false);
  });

  it('treats an empty value as not set', () => {
    expect(loadEnv({ PORT: '' }).port).toBe(4000);
  });

  it('checks callbacks against their own partner id, or the QR one when not set', () => {
    expect(
      loadEnv({ PAYMENT_PARTNER_ID: 'YCS', PAYMENT_CALLBACK_PARTNER_ID: 'CRP0000323' })
        .paymentCallbackPartnerId,
    ).toBe('CRP0000323');
    expect(
      loadEnv({ PAYMENT_PARTNER_ID: 'YCS', PAYMENT_CALLBACK_PARTNER_ID: '' })
        .paymentCallbackPartnerId,
    ).toBe('YCS');
  });

  it('keeps LINE login off unless asked for (no button on the login page)', () => {
    const demo = { CRM_MODE: 'mock', DEMO_MODE: 'true' };
    expect(loadEnv(demo).lineLoginMode).toBe('off');
    expect(loadEnv({ ...demo, LINE_LOGIN_MOCK: 'true' }).lineLoginMode).toBe('mock');
  });

  it('accepts several comma-separated origins', () => {
    const env = loadEnv({ WEB_ORIGIN: 'https://a.example, https://b.example' });
    expect(env.webOrigins).toEqual(['https://a.example', 'https://b.example']);
  });

  it('refuses to start with malformed values, listing every problem', () => {
    const load = () =>
      loadEnv({ PORT: 'abc', RATE_LIMIT_MAX: '0', LOG_LEVEL: 'loud' });
    expect(load).toThrow(/PORT/);
    expect(load).toThrow(/RATE_LIMIT_MAX/);
    expect(load).toThrow(/LOG_LEVEL/);
  });

  it('refuses a wildcard origin because the API sends credentials', () => {
    expect(() => loadEnv({ WEB_ORIGIN: '*' })).toThrow(/WEB_ORIGIN/);
  });

  it('requires explicit origin and database in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(
      /WEB_ORIGIN is required[\s\S]*DATABASE_URL is required/,
    );
    expect(() => loadEnv({ ...PRODUCTION, ...REAL_CRM })).not.toThrow();
  });

  it('listens only on this computer during development', () => {
    expect(loadEnv({}).listenHost).toBe('localhost');
    expect(loadEnv({ LISTEN_HOST: '0.0.0.0' }).listenHost).toBe('0.0.0.0');
    expect(loadEnv({ ...PRODUCTION, ...REAL_CRM }).listenHost).toBe('0.0.0.0');
  });

  it('turns test features off in production unless it is a demo site', () => {
    expect(loadEnv({}).demoMode).toBe(true);
    expect(loadEnv({ ...PRODUCTION, ...REAL_CRM }).demoMode).toBe(false);
    expect(loadEnv({ ...PRODUCTION, DEMO_MODE: 'true' }).demoMode).toBe(true);
  });

  it('refuses the mock CRM in production unless it is a demo site', () => {
    expect(() => loadEnv(PRODUCTION)).toThrow(/CRM_MODE/);
    expect(() => loadEnv({ ...PRODUCTION, DEMO_MODE: 'true' })).not.toThrow();
  });

  it('keeps logs quiet while tests run', () => {
    expect(loadEnv({ NODE_ENV: 'test' }).logLevel).toBe('silent');
  });

  it('refuses a session secret that is too short to be safe', () => {
    expect(() => loadEnv({ AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
  });
});
