import { receiptNoOf, receiptOf } from './receipt.js';

describe('receipt of a payment', () => {
  const paidAt = new Date('2026-11-17T02:22:45Z');

  it('numbers the receipt from the payment and splits the VAT from the paid amount', () => {
    expect(
      receiptOf({ id: 7014, status: 'PAID', paidAt, amount: 2400 }),
    ).toEqual({
      receiptNo: 'RC00007014',
      issuedAt: paidAt,
      vat: { ratePercent: 7, beforeVat: 2242.99, vat: 157.01 },
    });
  });

  it('has no receipt until the payment is paid', () => {
    expect(
      receiptOf({ id: 1, status: 'PENDING', paidAt: null, amount: 100 }),
    ).toBeNull();
    expect(
      receiptOf({ id: 1, status: 'EXPIRED', paidAt: null, amount: 100 }),
    ).toBeNull();
  });

  it('pads the receipt number to eight digits', () => {
    expect(receiptNoOf(52)).toBe('RC00000052');
  });
});
