import { codesOf, countByRole } from './role-accounts.js';

const accounts = [
  { empCode: 'A', roleId: 1n },
  { empCode: 'A', roleId: 2n },
  { empCode: 'B', roleId: 1n },
  { empCode: 'C', roleId: 3n },
];

describe('role accounts', () => {
  it('lists each employee once', () => {
    expect(codesOf(accounts)).toEqual(['A', 'B', 'C']);
  });

  it('counts an employee with two roles in both roles', () => {
    expect(countByRole(['A', 'B'], accounts)).toEqual({ '1': 2, '2': 1 });
  });

  it('ignores employees that do not match the search', () => {
    expect(countByRole([], accounts)).toEqual({});
  });
});
