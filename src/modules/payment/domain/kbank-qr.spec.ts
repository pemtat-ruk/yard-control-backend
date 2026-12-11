import { describe, expect, it } from 'vitest';
import {
  basicAuth,
  decideCallback,
  qrRequestBody,
  readCallback,
  readQrAnswer,
  sameSecret,
  toCents,
} from './kbank-qr.js';

const PARTNER = 'POS001';
const TXN = 'YCS2612031030001234';

const callbackBody = (over: Record<string, unknown> = {}) => ({
  partnerTxnUid: 'QRH001030118001',
  partnerId: PARTNER,
  statusCode: '00',
  txnAmount: 100.5,
  txnCurrencyCode: 'THB',
  txnNo: '201802080035496',
  reference1: TXN,
  cardNo: '1234-56xx-xxxx4501',
  ...over,
});

describe('basicAuth', () => {
  it('matches the example in the document', () => {
    expect(basicAuth('1234567890', '0987654321')).toBe(
      'Basic MTIzNDU2Nzg5MDowOTg3NjU0MzIx',
    );
  });
});

describe('toCents', () => {
  it.each([
    ['100.50', 10050],
    [100.5, 10050],
    ['100', 10000],
    [0.1, 10],
    ['0.07', 7],
    [' 25.00 ', 2500],
  ])('%p is %p satang', (value, cents) => {
    expect(toCents(value)).toBe(cents);
  });

  it.each([
    ['1.005'],
    [-1],
    ['-1'],
    ['abc'],
    [''],
    [null],
    [Number.NaN],
    ['1e3'],
  ])('refuses %p', (value) => {
    expect(toCents(value)).toBeNull();
  });
});

describe('qrRequestBody', () => {
  it('sends the amount with two decimals, our transaction number and the system name', () => {
    expect(qrRequestBody(TXN, 300)).toEqual({
      txnAmount: '300.00',
      reference1: TXN,
      reference4: 'YCS',
    });
  });
});

describe('readQrAnswer', () => {
  const expected = { transactionNo: TXN, amount: 100.5 };
  const answer = {
    partnerTxnUid: 'EWALLET671012345',
    qrCode: '000201010212...6304443F',
    txnAmount: '100.50',
    reference1: TXN,
  };

  it('takes the QR text and the gateway number', () => {
    expect(readQrAnswer(answer, expected)).toEqual({
      qrPayload: answer.qrCode,
      partnerTxnUid: 'EWALLET671012345',
    });
  });

  it.each([
    ['no QR', { ...answer, qrCode: '' }],
    ['another transaction', { ...answer, reference1: 'YCS999' }],
    ['another amount', { ...answer, txnAmount: '100.51' }],
    ['not an object', 'oops'],
    ['an over-long QR', { ...answer, qrCode: 'x'.repeat(251) }],
  ])('refuses %s', (_name, body) => {
    expect(readQrAnswer(body, expected)).toBeNull();
  });
});

describe('readCallback', () => {
  it('reads only what the system uses (no card number)', () => {
    const read = readCallback(callbackBody());
    expect(read).toEqual({
      partnerId: PARTNER,
      paid: true,
      reference1: TXN,
      amountCents: 10050,
      currency: 'THB',
      partnerTxnUid: 'QRH001030118001',
      txnNo: '201802080035496',
      errorCode: null,
      system: null,
    });
    expect(JSON.stringify(read)).not.toContain('4501');
  });

  it('a non-00 status is not paid', () => {
    expect(readCallback(callbackBody({ statusCode: '10' }))?.paid).toBe(false);
  });

  it.each([['partnerId'], ['statusCode'], ['reference1']])(
    'needs %s',
    (field) => {
      expect(readCallback(callbackBody({ [field]: undefined }))).toBeNull();
    },
  );
});

describe('decideCallback', () => {
  const read = (over: Record<string, unknown> = {}) => {
    const value = readCallback(callbackBody(over));
    if (!value) throw new Error('unreadable');
    return value;
  };
  const ours = { amountCents: 10050 };

  it('settles when partner, payment and amount all match', () => {
    expect(decideCallback(read(), PARTNER, ours)).toBe('SETTLE');
  });

  it('refuses another partner before anything else', () => {
    expect(decideCallback(read({ partnerId: 'POS002' }), PARTNER, null)).toBe(
      'WRONG_PARTNER',
    );
  });

  it('refuses when no partner id is configured', () => {
    expect(decideCallback(read(), '', ours)).toBe('WRONG_PARTNER');
  });

  it('settles a callback marked as ours in reference4', () => {
    expect(decideCallback(read({ reference4: 'YCS' }), PARTNER, ours)).toBe(
      'SETTLE',
    );
  });

  it("refuses another system's transaction under the same partner", () => {
    expect(decideCallback(read({ reference4: 'POS' }), PARTNER, ours)).toBe(
      'WRONG_PARTNER',
    );
  });

  it('an unknown transaction', () => {
    expect(decideCallback(read(), PARTNER, null)).toBe('UNKNOWN_PAYMENT');
  });

  it('a failed payment', () => {
    expect(decideCallback(read({ statusCode: '10' }), PARTNER, ours)).toBe(
      'NOT_PAID',
    );
  });

  it.each([
    ['one satang less', { txnAmount: 100.49 }],
    ['missing amount', { txnAmount: undefined }],
    ['another currency', { txnCurrencyCode: 'USD' }],
  ])('does not settle with %s', (_name, over) => {
    expect(decideCallback(read(over), PARTNER, ours)).toBe('WRONG_AMOUNT');
  });

  it('an amount sent as text still matches', () => {
    expect(decideCallback(read({ txnAmount: '100.50' }), PARTNER, ours)).toBe(
      'SETTLE',
    );
  });
});

describe('sameSecret', () => {
  it('compares exactly', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abcd', 'abc')).toBe(false);
    expect(sameSecret(undefined, 'abc')).toBe(false);
    expect(sameSecret('', '')).toBe(false);
  });
});
