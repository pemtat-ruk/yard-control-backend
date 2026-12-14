import {
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import sql from 'mssql';
import { ApiException } from '../../common/api-exception.js';
import { parseSqlServerUrl } from '../../common/sqlserver-url.js';
import { recordSystemLog } from '../../common/system-error-log.js';
import { env } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CrmClient,
  type CrmCustomer,
  type CrmLineBuyer,
  type CrmCustomerList,
  type CrmLookup,
} from './crm.client.js';

// ฐานข้อมูล CRM ของตลาด (CRM_MODE=db) — อ่านอย่างเดียว: ใช้แค่ SELECT แบบมี parameter และเปิด connection แบบ ReadOnly
// ห้ามเขียนอะไรกลับไปที่ CRM — บัญชีที่ใช้ควรมีสิทธิ์ SELECT เท่านั้นด้วย
//
// ที่มาของข้อมูล (ฝ่าย CRM แจ้ง 27 พ.ย. 2569):
// - แรงงาน: vwCustomerLineUserID ที่ CustomerGroupName มีคำว่า "แรงงาน" — บัตรแรงงาน CustomerIDcard, เบอร์ CustomerTelephone
// - ผู้ซื้อ: CustomerLineUserID ที่ UserGroup มีคำว่า "buyer" — เบอร์ DMPUserPhone
// - Status: 1 = ลงทะเบียนแล้ว, 0 = ยังไม่ได้ลงทะเบียน
// view แรงงานมีหลายแถวต่อคน (แถวละแผง/สัญญา) จึงเอาแถวแรกที่ลงทะเบียนแล้วก่อน
const LABOR_SELECT = `
  SELECT DISTINCT CustomerName AS fullName, CustomerIDcard AS crmId, Status AS status,
    CustomerIDcard AS cardNo, CustomerTelephone AS phone, ShirtNumber AS coatNo,
    NULL AS onlineOaDmp, NULL AS onlineOaInse
  FROM vwCustomerLineUserID
  WHERE CustomerGroupName LIKE N'%แรงงาน%'`;
const LABOR_SQL = (values: string) =>
  `${LABOR_SELECT} AND CustomerIDcard IN (${values})`;

const BUYER_SELECT = `
  SELECT CONCAT(FirstName, N' ', LastName) AS fullName, CAST(Id AS nvarchar(30)) AS crmId, Status AS status,
    NULL AS cardNo, DMPUserPhone AS phone, NULL AS coatNo,
    UserCodeOnlineOA_DMP AS onlineOaDmp, UserCodeOnlineOA_INSE AS onlineOaInse
  FROM CustomerLineUserID
  WHERE UserGroup LIKE N'%buyer%'`;
const BUYER_SQL = (values: string) =>
  `${BUYER_SELECT} AND DMPUserPhone IN (${values})`;
// เข้าสู่ระบบด้วย LINE: ผู้ซื้อที่ผูก LINE userId นี้ (ใช้ LIKE '%buyer%' เหมือนการค้นด้วยเบอร์)
const BUYER_BY_LINE_SQL = (values: string) =>
  `${BUYER_SELECT} AND LineUserID IN (${values})`;

// วัดเมื่อ 30 พ.ย. 2569: ผู้ซื้อ 200 คน ~0.1 วินาที แต่ view แรงงานช้าตามจำนวนคน (50 คน ~5.6 วินาที, 200 คน ~21 วินาที)
const BUYER_CHUNK = 200;
const LABOR_CHUNK = 50;
// คอลัมน์ UserCodeOnlineOA_* ของ ImportFileDetail
const ONLINE_OA_MAX_LENGTH = 50;

const REGISTERED = '1';
// view แรงงานใหญ่ (ค้นหนึ่งคน ~0.3 วินาที) — เกินนี้ถือว่า CRM ไม่ตอบ
const REQUEST_TIMEOUT_MS = 15_000;
const CONNECT_TIMEOUT_MS = 10_000;
// รายชื่อทั้งหมด (30 พ.ย. 2569): ผู้ซื้อ ~7,200 คน 0.2 วินาที, แรงงาน ~500 คน 32 วินาที (view ช้าทั้งก้อน)
// จึงให้เวลานานกว่าการค้นปกติ และใช้ผลเดิมซ้ำได้ช่วงสั้นๆ ไม่ให้ดึงซ้ำทุกครั้งที่ดาวน์โหลด
const LIST_TIMEOUT_MS = 90_000;
const LIST_REUSE_MS = 10 * 60 * 1000;
// ค้นแรงงานทีละชุด ~0.1 วินาทีต่อคน แต่ดึงทุกสถานะครั้งเดียว ~34 วินาที (7,321 แถว): เกินนี้ดึงครั้งเดียวเร็วกว่า
// ดึงใหม่ทุกครั้ง ไม่ใช้รายชื่อของแบบฟอร์มที่เก็บไว้
const LABOR_FULL_FROM = 300;

type CrmRow = {
  fullName: string | null;
  crmId: string;
  status: string | null;
  cardNo: string | null;
  phone: string | null;
  coatNo: string | null;
  onlineOaDmp: string | null;
  onlineOaInse: string | null;
};

const textOf = (value: string | null | undefined) => (value ?? '').trim();
const buyerKey = (phone: string | null) => `buyer:${textOf(phone)}`;
const laborKey = (cardNo: string | null | undefined, phone: string | null) =>
  `labor:${textOf(cardNo).toUpperCase()}:${textOf(phone)}`;

function groupByKey(entries: (readonly [string, CrmRow])[]) {
  const groups = new Map<string, CrmRow[]>();
  for (const [key, row] of entries) {
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

// Status ใน view มาจากการลงทะเบียนผ่าน LINE OA ของตลาด (1 = ลงทะเบียน, 0 = ยังไม่ลงทะเบียน, ว่าง = ไม่เคยผูก LINE)
// ผู้ซื้อทุกคนมาจาก LINE OA จึงต้องเป็น 1; แรงงานยืนยันตัวด้วยเลขบัตร + เบอร์ที่ตรงกันในแถวเดียว
// ไม่ต้องผูก LINE (มีแค่ ~500 จาก ~7,300 คนที่ผูก) — กันไว้เฉพาะแถวที่เป็น 0
const UNREGISTERED = '0';
export function isUsable(status: string | null | undefined, labor: boolean): boolean {
  const value = textOf(status);
  return labor ? value !== UNREGISTERED : value === REGISTERED;
}

// คนเดียวมีได้หลายแถว: เอาแถวที่ใช้ได้ก่อน แล้วเรียงตามรหัส CRM
// (ต้องได้แถวเดิมทุกครั้ง ไม่งั้นชื่อในแบบฟอร์มกับตอนตรวจนำเข้าอาจมาจากคนละแถว)
function pickCustomer(rows: CrmRow[], labor: boolean): CrmCustomer | null {
  const isRegistered = (row: CrmRow) => isUsable(row.status, labor);
  const [row] = [...rows].sort(
    (a, b) =>
      Number(isRegistered(b)) - Number(isRegistered(a)) ||
      a.crmId.localeCompare(b.crmId, 'en', { numeric: true }) ||
      textOf(a.fullName).localeCompare(textOf(b.fullName)),
  );
  if (!row) return null;
  const coatNo = textOf(row.coatNo);
  const oa = (value: string | null) =>
    textOf(value).slice(0, ONLINE_OA_MAX_LENGTH) || null;
  return {
    crmId: row.crmId,
    fullName: textOf(row.fullName),
    registered: isRegistered(row),
    coatNo: /^\d{1,9}$/.test(coatNo) ? Number(coatNo) : null,
    onlineOaDmp: oa(row.onlineOaDmp),
    onlineOaInse: oa(row.onlineOaInse),
  };
}

function unavailable(): ApiException {
  return new ApiException(
    HttpStatus.SERVICE_UNAVAILABLE,
    'CRM_UNAVAILABLE',
    'The CRM database is not responding',
  );
}

@Injectable()
export class DbCrmClient extends CrmClient implements OnModuleDestroy {
  private readonly logger = new Logger(DbCrmClient.name);
  private pool: Promise<sql.ConnectionPool> | null = null;
  // รายชื่อล่าสุดของแต่ละประเภท — อยู่ในหน่วยความจำเท่านั้น; คำขอพร้อมกันรอผลเดียวกัน
  private readonly lists = new Map<
    CrmLookup['userType'],
    { startedAt: number; result: Promise<CrmCustomerList> }
  >();

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findCustomers(lookups: CrmLookup[]): Promise<(CrmCustomer | null)[]> {
    const labor = lookups.filter((item) => item.userType === 'GREEN_SHIRT');
    const buyers = lookups.filter((item) => item.userType === 'BUYER');
    let laborRows: CrmRow[];
    let buyerRows: CrmRow[];
    const cards = new Set(
      labor.map((item) => textOf(item.laborCardNo).toUpperCase()),
    );
    try {
      laborRows =
        cards.size > LABOR_FULL_FROM
          ? await this.queryAll(LABOR_SELECT)
          : await this.query(LABOR_SQL, [...cards], LABOR_CHUNK);
      buyerRows = await this.query(
        BUYER_SQL,
        buyers.map((item) => item.phone),
        BUYER_CHUNK,
      );
    } catch (error) {
      await this.reportFailure(error);
      throw unavailable();
    }
    const found = groupByKey([
      ...laborRows.map(
        (row) => [laborKey(row.cardNo, row.phone), row] as const,
      ),
      ...buyerRows.map((row) => [buyerKey(row.phone), row] as const),
    ]);
    return lookups.map((item) =>
      pickCustomer(
        found.get(
          item.userType === 'GREEN_SHIRT'
            ? laborKey(item.laborCardNo, item.phone)
            : buyerKey(item.phone),
        ) ?? [],
        item.userType === 'GREEN_SHIRT',
      ),
    );
  }

  async findBuyerByLineUserId(
    lineUserId: string,
  ): Promise<CrmLineBuyer | null> {
    let rows: CrmRow[];
    try {
      rows = await this.query(BUYER_BY_LINE_SQL, [lineUserId], 1);
    } catch (error) {
      await this.reportFailure(error);
      throw unavailable();
    }
    // LINE เดียวมีได้หลายแถว: ใช้แถวเดียวกับที่ pickCustomer เลือก (ลงทะเบียนแล้วก่อน) และต้องมีเบอร์
    const customer = pickCustomer(
      rows.filter((row) => textOf(row.phone) !== ''),
      false,
    );
    const row = rows.find((item) => item.crmId === customer?.crmId);
    if (!customer || !row) return null;
    return { phone: textOf(row.phone), customer };
  }

  listCustomers(userType: CrmLookup['userType']): Promise<CrmCustomerList> {
    const last = this.lists.get(userType);
    if (last && Date.now() - last.startedAt < LIST_REUSE_MS) return last.result;
    const result = this.loadList(userType);
    this.lists.set(userType, { startedAt: Date.now(), result });
    // ดึงไม่สำเร็จ: ไม่เก็บไว้ ครั้งหน้าลองใหม่ได้ทันที
    result.catch(() => {
      if (this.lists.get(userType)?.result === result) {
        this.lists.delete(userType);
      }
    });
    // ไม่ถือข้อมูลส่วนบุคคลไว้เกินเวลาที่ใช้ซ้ำได้
    setTimeout(() => {
      if (this.lists.get(userType)?.result === result) {
        this.lists.delete(userType);
      }
    }, LIST_REUSE_MS).unref();
    return result;
  }

  private async loadList(
    userType: CrmLookup['userType'],
  ): Promise<CrmCustomerList> {
    const isLabor = userType === 'GREEN_SHIRT';
    try {
      const rows = await this.queryAll(
        isLabor
          ? `${LABOR_SELECT} AND (Status IS NULL OR LTRIM(RTRIM(Status)) <> '${UNREGISTERED}')`
          : `${BUYER_SELECT} AND Status = '${REGISTERED}'`,
      );
      const people = groupByKey(
        rows
          .filter((row) => !isLabor || textOf(row.cardNo) !== '')
          .map(
            (row) =>
              [
                isLabor ? laborKey(row.cardNo, row.phone) : buyerKey(row.phone),
                row,
              ] as const,
          ),
      );
      const customers = [...people.values()].flatMap((rows) => {
        const picked = pickCustomer(rows, isLabor);
        if (!picked) return [];
        return [
          {
            fullName: picked.fullName,
            phone: textOf(rows[0].phone),
            laborCardNo: isLabor ? textOf(rows[0].cardNo).toUpperCase() : null,
            coatNo: picked.coatNo ?? null,
            onlineOaDmp: picked.onlineOaDmp ?? null,
            onlineOaInse: picked.onlineOaInse ?? null,
          },
        ];
      });
      return { customers, extractedAt: new Date() };
    } catch (error) {
      await this.reportFailure(error);
      throw unavailable();
    }
  }

  // SELECT ทั้งรายชื่อ ใช้ connection แยกที่รอได้นาน ปิดทันทีเมื่อเสร็จ — การค้นปกติยังใช้เวลารอสั้นเหมือนเดิม
  private async queryAll(statement: string): Promise<CrmRow[]> {
    const pool = await this.openPool(LIST_TIMEOUT_MS);
    try {
      return (await pool.request().query<CrmRow>(statement)).recordset;
    } finally {
      await pool.close().catch(() => undefined);
    }
  }

  // SELECT แบบมี parameter ทีละชุด ต่อกัน (ไม่ยิงพร้อมกัน เพื่อไม่เพิ่มภาระให้ CRM)
  private async query(
    statement: (values: string) => string,
    values: string[],
    chunkSize: number,
  ): Promise<CrmRow[]> {
    const unique = [...new Set(values.filter((value) => value !== ''))];
    const rows: CrmRow[] = [];
    for (let start = 0; start < unique.length; start += chunkSize) {
      const chunk = unique.slice(start, start + chunkSize);
      const request = (await this.connect()).request();
      chunk.forEach((value, index) =>
        request.input(`value${index}`, sql.NVarChar, value),
      );
      const result = await request.query<CrmRow>(
        statement(chunk.map((_, index) => `@value${index}`).join(', ')),
      );
      rows.push(...result.recordset);
    }
    return rows;
  }

  async onModuleDestroy(): Promise<void> {
    const pool = await this.pool?.catch(() => null);
    await pool?.close();
  }

  private connect(): Promise<sql.ConnectionPool> {
    if (!this.pool) {
      this.pool = this.openPool(REQUEST_TIMEOUT_MS).catch((error: unknown) => {
        // เชื่อมไม่ได้: ลองใหม่ในคำขอถัดไป ไม่ค้าง pool ที่พังไว้
        this.pool = null;
        throw error;
      });
    }
    return this.pool;
  }

  private openPool(requestTimeout: number): Promise<sql.ConnectionPool> {
    const config = parseSqlServerUrl(env.crmDatabaseUrl ?? '');
    return new sql.ConnectionPool({
      ...config,
      options: {
        ...config.options,
        readOnlyIntent: true,
        appName: 'YCS-CRM-READONLY',
      },
      requestTimeout,
      connectionTimeout: CONNECT_TIMEOUT_MS,
    }).connect();
  }

  // บันทึก SystemErrorLog ตามตัวอย่างของ SA (CRM_TIMEOUT) — ไม่ใส่เบอร์/บัตรลง log (ข้อมูลส่วนบุคคล)
  private async reportFailure(error: unknown): Promise<void> {
    const code =
      error instanceof Error && 'code' in error ? String(error.code) : '';
    const timeout = code === 'ETIMEOUT';
    this.logger.error(`CRM lookup failed: ${code || 'unknown error'}`);
    await recordSystemLog(this.prisma, {
      level: 'ERROR',
      module: 'BOOKING',
      functionName: 'ValidateCustomerCRM',
      code: timeout ? 'CRM_TIMEOUT' : 'CRM_UNAVAILABLE',
      message: timeout
        ? 'ไม่สามารถเชื่อมต่อระบบ CRM ได้ (หมดเวลา)'
        : 'ไม่สามารถเชื่อมต่อระบบ CRM ได้',
      referenceType: 'CUSTOMER',
    });
  }
}
