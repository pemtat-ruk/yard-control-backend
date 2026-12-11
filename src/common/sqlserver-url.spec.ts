import { parseSqlServerUrl } from './sqlserver-url.js';

describe('parseSqlServerUrl', () => {
  it('reads the Prisma-style connection string', () => {
    expect(
      parseSqlServerUrl(
        'sqlserver://10.0.0.5:1444;database=CRM;user=reader;password=p@ss=1;encrypt=true;trustServerCertificate=true',
      ),
    ).toEqual({
      server: '10.0.0.5',
      port: 1444,
      database: 'CRM',
      user: 'reader',
      password: 'p@ss=1',
      options: { encrypt: true, trustServerCertificate: true },
    });
  });

  it('uses the default port and strict certificates when not given', () => {
    const config = parseSqlServerUrl(
      'sqlserver://db;database=CRM;user=u;password=p',
    );
    expect(config.port).toBe(1433);
    expect(config.options).toEqual({
      encrypt: true,
      trustServerCertificate: false,
    });
  });

  it('rejects a string that is missing the database or login', () => {
    expect(() =>
      parseSqlServerUrl('sqlserver://db;user=u;password=p'),
    ).toThrow();
    expect(() => parseSqlServerUrl('postgresql://db/crm')).toThrow();
  });
});
