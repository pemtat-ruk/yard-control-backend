-- เลิกใช้ตาราง Receipt (ไม่มีใน DDL ของ SA): ใบเสร็จสร้างจาก PaymentTransaction ที่ชำระแล้ว
-- เลขที่ = RC + ID, วันที่ออก = PaidAt, ภาษีแยกจากยอดรวมภาษี (payment/domain/receipt.ts) — ค่าเดิมทุกใบคำนวณกลับได้ตรงกัน
ALTER TABLE [dbo].[Receipt] DROP CONSTRAINT [Receipt_PaymentID_fkey];
DROP TABLE [dbo].[Receipt];
