import { fineState, fineTotals } from './fine-state.js';

describe('fineState', () => {
  it('reads the payment status of the fine', () => {
    expect(fineState({ paymentStatus: 'P', isActive: true })).toBe('PAID');
    expect(fineState({ paymentStatus: 'W', isActive: true })).toBe('UNPAID');
    expect(fineState({ paymentStatus: 'C', isActive: true })).toBe('CANCELLED');
    expect(fineState({ paymentStatus: 'W', isActive: false })).toBe(
      'CANCELLED',
    );
  });

  it('keeps a paid fine as paid even when it was switched off later', () => {
    expect(fineState({ paymentStatus: 'P', isActive: false })).toBe('PAID');
  });
});

describe('fineTotals', () => {
  it('leaves cancelled fines out of the amounts', () => {
    expect(
      fineTotals([
        { state: 'PAID', amount: 200 },
        { state: 'UNPAID', amount: 400 },
        { state: 'UNPAID', amount: 200 },
        { state: 'CANCELLED', amount: 900 },
      ]),
    ).toEqual({
      fines: 4,
      paidCount: 1,
      unpaidCount: 2,
      cancelledCount: 1,
      paidAmount: 200,
      unpaidAmount: 600,
    });
  });
});
