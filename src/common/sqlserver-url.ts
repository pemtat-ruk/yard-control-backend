// แปลง connection string รูปแบบเดียวกับ DATABASE_URL ของ Prisma
// "sqlserver://host:port;database=X;user=Y;password=Z;encrypt=true;trustServerCertificate=true"
// เป็นค่าตั้งของ mssql — ใช้กับฐานข้อมูลภายนอกที่อ่านอย่างเดียว (CRM)
export type SqlServerConfig = {
  server: string;
  port: number;
  database: string;
  user: string;
  password: string;
  options: { encrypt: boolean; trustServerCertificate: boolean };
};

const DEFAULT_PORT = 1433;
const PREFIX = 'sqlserver://';

export function parseSqlServerUrl(url: string): SqlServerConfig {
  if (!url.startsWith(PREFIX)) {
    throw new Error('Connection string must start with sqlserver://');
  }
  const [address, ...pairs] = url.slice(PREFIX.length).split(';');
  const [server, port] = address.split(':');
  // แยกที่ "=" ตัวแรกเท่านั้น: รหัสผ่านมี "=" ได้
  const values = new Map(
    pairs
      .filter((pair) => pair.includes('='))
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at).trim().toLowerCase(), pair.slice(at + 1)];
      }),
  );
  const database = values.get('database');
  const user = values.get('user') ?? values.get('username');
  const password = values.get('password');
  if (!server || !database || !user || password === undefined) {
    throw new Error(
      'Connection string needs host, database, user and password',
    );
  }
  return {
    server,
    port: port ? Number(port) : DEFAULT_PORT,
    database,
    user,
    password,
    options: {
      encrypt: values.get('encrypt') !== 'false',
      trustServerCertificate: values.get('trustservercertificate') === 'true',
    },
  };
}
