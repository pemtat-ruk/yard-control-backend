import { hashPassword, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('accepts the right password and rejects a wrong one', () => {
    const stored = hashPassword('correct horse');
    expect(verifyPassword('correct horse', stored)).toBe(true);
    expect(verifyPassword('wrong', stored)).toBe(false);
  });

  it('never stores the password itself and salts every hash', () => {
    const first = hashPassword('secret');
    expect(first).not.toContain('secret');
    expect(hashPassword('secret')).not.toBe(first);
  });

  it('rejects accounts that have no password', () => {
    expect(verifyPassword('anything', null)).toBe(false);
    expect(verifyPassword('', '                    ')).toBe(false);
  });

  // vwEmployee_List ของบริษัท: Password char(20) ข้อความธรรมดาเติมช่องว่างท้าย
  it('checks plain-text passwords padded by a char column', () => {
    const stored = 'pass1234'.padEnd(20, ' ');
    expect(verifyPassword('pass1234', stored)).toBe(true);
    expect(verifyPassword('pass123', stored)).toBe(false);
    expect(verifyPassword('PASS1234', stored)).toBe(false);
    expect(verifyPassword('', stored)).toBe(false);
  });
});
