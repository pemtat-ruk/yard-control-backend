import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

export type CrmLookup = {
  userType: 'GREEN_SHIRT' | 'BUYER';
  phone: string;
  laborCardNo?: string;
};
// registered = ใช้ระบบได้: ผู้ซื้อต้องลงทะเบียน LINE OA แล้ว (Status 1); แรงงานใช้ได้ถ้าไม่ใช่ Status 0 (ดู isUsable)
export type CrmCustomer = {
  crmId: string;
  fullName: string;
  registered: boolean;
  coatNo?: number | null; // เบอร์เสื้อ (แรงงาน)
  // รหัสผู้ใช้ LINE OA (ผู้ซื้อ) — เก็บใน ImportFileDetail
  onlineOaDmp?: string | null;
  onlineOaInse?: string | null;
};

// ผู้ซื้อที่พบจาก LINE userId (เข้าสู่ระบบด้วย LINE) — phone ใช้เป็นรหัสลูกค้าใน YCS เหมือนเข้าด้วยเบอร์
export type CrmLineBuyer = { phone: string; customer: CrmCustomer };

// ลูกค้าที่ลงทะเบียนแล้วหนึ่งคน (รายชื่อในแบบฟอร์มนำเข้า)
export type CrmListedCustomer = {
  fullName: string;
  phone: string;
  laborCardNo: string | null;
  coatNo: number | null;
  onlineOaDmp: string | null;
  onlineOaInse: string | null;
};
// extractedAt = เวลาที่ดึงจาก CRM จริง (อาจเป็นรายชื่อที่ดึงไว้ก่อนหน้า)
export type CrmCustomerList = {
  customers: CrmListedCustomer[];
  extractedAt: Date;
};

// ข้อ 1: ผู้ขอใช้บริการต้องมีข้อมูลใน CRM ก่อนลงทะเบียน
// โมดูลอื่นพึ่ง class นี้เท่านั้น เมื่อได้ API spec ของ CRM ให้เพิ่ม class ที่เรียก API จริงแล้วสลับใน CrmModule
export abstract class CrmClient {
  // ค้นหลายคนในครั้งเดียว — ผลเรียงตรงกับ lookups (ไม่พบ = null)
  abstract findCustomers(lookups: CrmLookup[]): Promise<(CrmCustomer | null)[]>;

  // ลูกค้าที่ลงทะเบียนแล้วทุกคนของประเภทนี้
  abstract listCustomers(
    userType: CrmLookup['userType'],
  ): Promise<CrmCustomerList>;

  // ผู้ซื้อที่ผูก LINE นี้ไว้ (CustomerLineUserID.LineUserID) — ไม่พบ = null
  abstract findBuyerByLineUserId(
    lineUserId: string,
  ): Promise<CrmLineBuyer | null>;

  async findCustomer(lookup: CrmLookup): Promise<CrmCustomer | null> {
    return (await this.findCustomers([lookup]))[0];
  }
}

// เบอร์ที่ลงท้ายด้วยเลขนี้ถือว่า "ไม่พบใน CRM" เพื่อให้ทดสอบกรณีลงทะเบียนไม่ผ่านได้
const MOCK_NOT_FOUND_SUFFIX = '0000';
const NAME_DIGITS = 4;
// รายชื่อจำลอง: มีคนชื่อซ้ำ (ท้ายเบอร์ 0001) ให้ทดสอบการเลือกชื่อ — ชื่อตรงกับที่ findCustomers ตอบ
const MOCK_BUYER_PHONES = ['0800000001', '0810000001', '0899991234'];
const MOCK_LABOR = [
  { phone: '0800000002', laborCardNo: 'LB9001' },
  { phone: '0822223333', laborCardNo: 'CG000099' },
];
const mockName = (phone: string) => `ลูกค้า ${phone.slice(-NAME_DIGITS)}`;
// LINE จำลอง: userId ตั้งต้น = ผู้ซื้อทดสอบเบอร์แรก; ลงท้าย 0000 = ไม่พบ; userId อื่น (เช่น LINE จริงของผู้ทดสอบ) = ผู้ซื้อเบอร์ 09 ที่คิดจาก userId
const MOCK_LINE_BUYERS: Record<string, string> = {
  [`U${'0'.repeat(31)}1`]: MOCK_BUYER_PHONES[0],
};
const MOCK_LINE_PHONE_DIGITS = 8;
const mockLinePhone = (lineUserId: string) =>
  `09${(BigInt(`0x${createHash('sha256').update(lineUserId).digest('hex').slice(0, 15)}`) % 10n ** BigInt(MOCK_LINE_PHONE_DIGITS)).toString().padStart(MOCK_LINE_PHONE_DIGITS, '0')}`;

// ตัวจำลอง: ตอบว่าพบข้อมูลของทุกเบอร์ ยกเว้นเบอร์ที่ลงท้าย 0000
@Injectable()
export class MockCrmClient extends CrmClient {
  findCustomers(lookups: CrmLookup[]): Promise<(CrmCustomer | null)[]> {
    return Promise.resolve(
      lookups.map(({ phone }) =>
        phone.endsWith(MOCK_NOT_FOUND_SUFFIX)
          ? null
          : {
              crmId: `MOCK-${phone}`,
              fullName: mockName(phone),
              registered: true,
            },
      ),
    );
  }

  findBuyerByLineUserId(lineUserId: string): Promise<CrmLineBuyer | null> {
    if (lineUserId.endsWith(MOCK_NOT_FOUND_SUFFIX))
      return Promise.resolve(null);
    const phone = MOCK_LINE_BUYERS[lineUserId] ?? mockLinePhone(lineUserId);
    return Promise.resolve({
      phone,
      customer: {
        crmId: `MOCK-${phone}`,
        fullName: mockName(phone),
        registered: true,
      },
    });
  }

  listCustomers(userType: CrmLookup['userType']): Promise<CrmCustomerList> {
    const people =
      userType === 'GREEN_SHIRT'
        ? MOCK_LABOR
        : MOCK_BUYER_PHONES.map((phone) => ({ phone, laborCardNo: null }));
    return Promise.resolve({
      extractedAt: new Date(),
      customers: people.map((person, index) => ({
        ...person,
        fullName: mockName(person.phone),
        coatNo: userType === 'GREEN_SHIRT' ? index + 1 : null,
        onlineOaDmp: null,
        onlineOaInse: null,
      })),
    });
  }
}
