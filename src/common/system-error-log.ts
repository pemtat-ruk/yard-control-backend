import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

// แถวของ SystemErrorLog (DDL ของ SA) — ข้อผิดพลาดของระบบและเหตุการณ์ที่ต้องตรวจย้อนหลัง
// ใช้รหัสตามตัวอย่างของ SA; ห้ามใส่เบอร์โทร เลขบัตร หรือข้อความ error ดิบ
export type SystemLogEntry = {
  level: 'CRITICAL' | 'ERROR' | 'WARNING' | 'INFO';
  module: string;
  functionName: string;
  code: string;
  message: string;
  referenceType?: string;
  referenceId?: string;
  createdBy?: string;
};

// ผู้บันทึกเมื่อระบบบันทึกเอง
const SYSTEM_ACTOR = 'SYSTEM';

// บันทึกไม่สำเร็จต้องไม่ทำให้งานหลักล้ม (เช่น การเข้าสู่ระบบ) ผู้เรียกจึงไม่ต้องจับ error
export async function recordSystemLog(
  prisma: PrismaService | Prisma.TransactionClient,
  entry: SystemLogEntry,
  now: Date = new Date(),
): Promise<void> {
  try {
    await prisma.systemErrorLog.create({
      data: {
        errorDateTime: now,
        errorLevel: entry.level,
        moduleName: entry.module,
        functionName: entry.functionName,
        errorCode: entry.code,
        errorMessage: entry.message,
        referenceType: entry.referenceType ?? null,
        referenceId: entry.referenceId ?? null,
        createdBy: entry.createdBy ?? SYSTEM_ACTOR,
        createdDate: now,
      },
    });
  } catch {
    // ตารางบันทึกเป็นข้อมูลประกอบ — ไม่ขัดงานหลัก
  }
}
