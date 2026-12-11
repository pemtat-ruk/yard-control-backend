-- Fine.CusId: เจ้าของค่าปรับ (= CRMCustomer.CusId) — เพิ่ม 8 ธ.ค. 2569
-- เดิมรู้เจ้าของจากใบจองเท่านั้น (Fine.BookingNo → BookingHeader.BookingCusId) ซึ่งใช้ไม่ได้กับรถที่ไม่ได้จอง
-- BookingNo / BookingDetailID ใน DDL ของ SA เป็น NULL ได้อยู่แล้ว ไม่ต้องแก้
-- ค่าปรับเดิม: เติม CusId จากใบจองของมัน
BEGIN TRY

BEGIN TRAN;

IF COL_LENGTH(N'dbo.Fine', N'CusId') IS NULL
    ALTER TABLE [dbo].[Fine] ADD [CusId] NVARCHAR(6) NULL;

EXEC(N'UPDATE f SET f.CusId = b.BookingCusId FROM [dbo].[Fine] f JOIN [dbo].[BookingHeader] b ON b.BookingNo = f.BookingNo WHERE f.CusId IS NULL;');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'Fine_CusId_idx' AND object_id = OBJECT_ID(N'[dbo].[Fine]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [Fine_CusId_idx] ON [dbo].[Fine]([CusId]);');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
