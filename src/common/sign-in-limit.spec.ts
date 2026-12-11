import { accountOf } from './sign-in-limit.js';

describe('account used for the sign-in limit', () => {
  it('ignores fields that the customer sign-in does not use', () => {
    const account = accountOf({ userType: 'BUYER', phone: '0800000001' });
    expect(
      accountOf({
        userType: 'BUYER',
        phone: '0800000001',
        employeeCode: 'x1',
        laborCardNo: 'y1',
      }),
    ).toBe(account);
  });

  it.each(['it001', ' IT001 ', 'IT​001', 'ＩＴ００１'])(
    'counts %j as the same employee',
    (employeeCode) => {
      expect(accountOf({ userType: 'EMPLOYEE', employeeCode })).toBe(
        'employee:IT001',
      );
    },
  );

  it('counts different accounts separately', () => {
    expect(accountOf({ userType: 'BUYER', phone: '0800000001' })).not.toBe(
      accountOf({ userType: 'BUYER', phone: '0800000002' }),
    );
  });

  it.each([undefined, null, {}, { userType: 'EMPLOYEE', employeeCode: 1 }])(
    'accepts a malformed body: %j',
    (body) => {
      expect(() => accountOf(body)).not.toThrow();
    },
  );
});
