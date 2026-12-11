import type { UserType } from '../../auth/domain/permissions.js';

export type BlacklistFine = {
  id: number;
  fineNo: string;
  bookingNo: string | null;
  slot: string;
  amount: number;
  createdAt: string;
  // อนุมัติให้จองได้แล้ว (ยังไม่ชำระ) — null = ยังปิดสิทธิ์จอง
  release: { by: string; at: string; reason: string } | null;
};

export type BlacklistEntry = {
  customerId: string;
  customerName: string;
  customerType: UserType;
  blocked: boolean;
  totalAmount: number;
  fines: BlacklistFine[];
};

export type FineOfCustomer = {
  customer: Pick<
    BlacklistEntry,
    'customerId' | 'customerName' | 'customerType'
  >;
  fine: BlacklistFine;
};

// รวมค่าปรับค้างชำระเป็นรายลูกค้า: มีใบที่ยังไม่อนุมัติแม้แต่ใบเดียว = ยังถูกปิดสิทธิ์
// คนที่ถูกปิดสิทธิ์อยู่ขึ้นก่อน ที่เหลือคงลำดับเดิม
export function groupBlacklist(rows: FineOfCustomer[]): BlacklistEntry[] {
  const entries = new Map<string, BlacklistEntry>();
  for (const { customer, fine } of rows) {
    const entry = entries.get(customer.customerId) ?? {
      ...customer,
      blocked: false,
      totalAmount: 0,
      fines: [],
    };
    entry.fines.push(fine);
    entry.totalAmount += fine.amount;
    entry.blocked ||= fine.release === null;
    entries.set(customer.customerId, entry);
  }
  return [...entries.values()].sort(
    (a, b) => Number(b.blocked) - Number(a.blocked),
  );
}
