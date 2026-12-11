import {
  hasPermission,
  type Permission,
  type SessionUser,
  type UserType,
} from './permissions.js';

type Viewer = SessionUser & { id: string; type: UserType };

// การจอง ค่าปรับ หรือการชำระหนึ่งรายการ: เจ้าของ (ลูกค้า) และพนักงานผู้บันทึก
export type RecordOwner = {
  customerId?: string | null;
  createdBy?: string | null;
};

// ลูกค้าเข้าถึงได้เฉพาะของตนเอง พนักงานต้องมีสิทธิ์ตามเมนูของ SA
// หรือเป็นผู้บันทึกรายการนั้นเอง (จองแทนหรือบันทึกค่าปรับแล้วต้องเปิด QR ให้ลูกค้าได้)
export function canAccessRecord(
  user: Viewer,
  owner: RecordOwner,
  ...anyOf: Permission[]
): boolean {
  if (user.type !== 'EMPLOYEE') return owner.customerId === user.id;
  return hasPermission(user, ...anyOf) || owner.createdBy === user.id;
}
