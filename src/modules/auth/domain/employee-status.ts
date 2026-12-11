// EmpStatus ที่ใช้ระบบได้: '1' (ข้อมูลพนักงานของบริษัท) และ 'A' (ข้อมูลตั้งต้นของเรา)
// ค่าอื่นและค่าว่างใช้ไม่ได้ — [รอ SA] ยืนยันความหมายของ 0, 2, 7, 8
// ใช้ที่เดียวกันทั้งเข้าสู่ระบบ คนที่เข้าสู่ระบบอยู่ ให้กลุ่มสิทธิ์ แจ้งผู้ตรวจ และตัวกรองของหน้าผู้ใช้
export const ACTIVE_EMP_STATUSES = ['1', 'A'];

export function isEmployeeActive(empStatus: string | null): boolean {
  // view จริงเป็น char เติมช่องว่างท้าย
  return ACTIVE_EMP_STATUSES.includes((empStatus ?? '').trimEnd());
}
