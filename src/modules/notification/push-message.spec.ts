import { describe, expect, it } from 'vitest';
import { isPushEndpoint, pushMessage, pushSummary } from './push-message.js';

describe('isPushEndpoint', () => {
  it.each([
    ['https://fcm.googleapis.com/fcm/send/abc:APA91b'],
    ['https://web.push.apple.com/QGuQyavXutnMH'],
    ['https://updates.push.services.mozilla.com/wpush/v2/gAAAA'],
    ['https://wns2-sg2p.notify.windows.com/w/?token=BQYAAA'],
  ])('accepts the push service %s', (url) => {
    expect(isPushEndpoint(url)).toBe(true);
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['an internal address', 'https://192.168.40.27/x'],
    ['a look-alike host', 'https://fcm.googleapis.com.evil.example/x'],
    ['a host that only ends the same', 'https://evilpush.apple.com/x'],
    ['another port', 'https://fcm.googleapis.com:8443/x'],
    ['credentials in the URL', 'https://a:b@fcm.googleapis.com/x'],
    ['not a URL', 'fcm.googleapis.com'],
    ['too long', `https://fcm.googleapis.com/${'x'.repeat(1000)}`],
  ])('refuses %s', (_name, url) => {
    expect(isPushEndpoint(url)).toBe(false);
  });
});

describe('pushMessage', () => {
  const base = { id: 7, message: 'BK2026-12-0001 · P5-12', transDetailId: null };

  it('opens the booking of a booking notification', () => {
    expect(
      pushMessage({ ...base, type: 'PARKING_EXPIRING', transId: 'BK2026-12-0001' }),
    ).toEqual({
      title: 'ใกล้หมดเวลาจอด',
      body: 'BK2026-12-0001 · P5-12',
      url: '/th/bookings/detail?id=BK2026-12-0001',
      tag: 'ycs-noti-7',
    });
  });

  it('opens the fine of a fine notification', () => {
    expect(
      pushMessage({
        ...base,
        type: 'FINE_ISSUED',
        transId: 'F2026-12-0001',
        transDetailId: 31n,
      }).url,
    ).toBe('/th/fines?id=31');
  });

  it('sends inspectors to the inspection page', () => {
    expect(
      pushMessage({ ...base, type: 'PARKING_OVERTIME', transId: 'BK2026-12-0001' }).url,
    ).toBe('/th/inspect');
  });

  it('falls back to the home page', () => {
    expect(pushMessage({ ...base, type: 'PAYMENT_DUE', transId: null }).url).toBe('/th');
  });
});

describe('pushSummary', () => {
  const row = (id: number, type: 'PARKING_EXPIRING' | 'FINE_ISSUED') => ({
    id,
    type,
    message: `เรื่อง ${id}`,
    transId: `BK2026-12-000${id}`,
    transDetailId: type === 'FINE_ISSUED' ? BigInt(id) : null,
  });

  it('sends nothing when there is nothing new', () => {
    expect(pushSummary([])).toBeNull();
  });

  it('sends a single notification as it is', () => {
    expect(pushSummary([row(5, 'PARKING_EXPIRING')])).toEqual(
      pushMessage(row(5, 'PARKING_EXPIRING')),
    );
  });

  it('sums up several notifications into one, opening the newest', () => {
    expect(pushSummary([row(9, 'FINE_ISSUED'), row(8, 'PARKING_EXPIRING')])).toEqual({
      title: 'การแจ้งเตือนใหม่ 2 รายการ',
      body: 'ถูกบันทึกค่าปรับจอดเกินเวลา · ใกล้หมดเวลาจอด',
      url: '/th/fines?id=9',
      tag: 'ycs-noti-9',
    });
  });
});
