-- PaymentTransaction.QRRefNo: bigint → varchar(100)
-- เลขอ้างอิงจาก DMP (partnerTxnUid เช่น EWALLET691208036) มีตัวอักษร ใส่ช่องตัวเลขไม่ได้ — เอกสาร DMP กำหนด string(100)
-- ค่าเดิมเป็นตัวเลข แปลงเป็นข้อความได้ตรงตัว; index ห้ามซ้ำ (ยกเว้นค่าว่าง) สร้างกลับเหมือนเดิม
-- YCSDB ไม่มี index นี้ (ตาราง SA สร้างเอง) จึงลบเฉพาะเมื่อมี
BEGIN TRY

BEGIN TRAN;

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'PaymentTransaction_QRRefNo_key' AND object_id = OBJECT_ID(N'[dbo].[PaymentTransaction]'))
    DROP INDEX [PaymentTransaction_QRRefNo_key] ON [dbo].[PaymentTransaction];

ALTER TABLE [dbo].[PaymentTransaction] ALTER COLUMN [QRRefNo] VARCHAR(100) NULL;

EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [PaymentTransaction_QRRefNo_key] ON [dbo].[PaymentTransaction]([QRRefNo]) WHERE [QRRefNo] IS NOT NULL;');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
