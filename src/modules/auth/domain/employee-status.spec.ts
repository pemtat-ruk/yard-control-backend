import { isEmployeeActive } from './employee-status.js';

describe('isEmployeeActive', () => {
  it.each(['1', 'A', '1   '])('allows %j', (status) => {
    expect(isEmployeeActive(status)).toBe(true);
  });

  it.each([
    '0',
    '2',
    '7',
    '8',
    '10',
    'I',
    'INACTIVE',
    'RESIGN',
    'X',
    '',
    ' ',
    null,
  ])('refuses %j', (status) => {
    expect(isEmployeeActive(status)).toBe(false);
  });
});
