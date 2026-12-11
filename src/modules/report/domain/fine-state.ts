import type { FineState } from '../dto/fine-report-query.dto.js';

// Fine.PaymentStatus: P ชำระแล้ว, C ถูกยกเลิก, นอกนั้นยังไม่ชำระ — ชำระแล้วนับเป็นรายรับเสมอ
export function fineState(fine: {
  paymentStatus: string;
  isActive: boolean;
}): FineState {
  if (fine.paymentStatus === 'P') return 'PAID';
  if (fine.paymentStatus === 'C' || !fine.isActive) return 'CANCELLED';
  return 'UNPAID';
}

export type FineTotals = {
  fines: number;
  paidCount: number;
  unpaidCount: number;
  cancelledCount: number;
  paidAmount: number;
  unpaidAmount: number;
};

export function fineTotals(
  rows: { state: FineState; amount: number }[],
): FineTotals {
  const of = (state: FineState) => rows.filter((row) => row.state === state);
  const sum = (state: FineState) =>
    of(state).reduce((total, row) => total + row.amount, 0);
  return {
    fines: rows.length,
    paidCount: of('PAID').length,
    unpaidCount: of('UNPAID').length,
    cancelledCount: of('CANCELLED').length,
    paidAmount: sum('PAID'),
    unpaidAmount: sum('UNPAID'),
  };
}
