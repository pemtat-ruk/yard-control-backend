type RoleAccount = { empCode: string; roleId: bigint };

// รหัสพนักงานที่มีกลุ่มสิทธิ์ ไม่ซ้ำ
export function codesOf(accounts: RoleAccount[]): string[] {
  return [...new Set(accounts.map((account) => account.empCode))];
}

// RoleID → จำนวนพนักงานใน empCodes ที่อยู่ในกลุ่มนั้น (คนที่มีหลายกลุ่มนับในทุกกลุ่ม)
export function countByRole(
  empCodes: string[],
  accounts: RoleAccount[],
): Record<string, number> {
  const matched = new Set(empCodes);
  const counts: Record<string, number> = {};
  for (const account of accounts) {
    if (!matched.has(account.empCode)) continue;
    const roleId = String(account.roleId);
    counts[roleId] = (counts[roleId] ?? 0) + 1;
  }
  return counts;
}
