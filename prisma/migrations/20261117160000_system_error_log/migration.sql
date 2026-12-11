-- SystemErrorLog ตาม DDL ของ SA (ID ยังไม่มี IDENTITY/PK — รอ SA) ใช้บันทึกการเข้าสู่ระบบที่ใส่รหัสผ่านผิด
-- เลิกใช้ LoginAttempt (ไม่มีใน DDL ของ SA): ไม่ล็อกบัญชีแล้ว การเดาถี่ๆ จำกัดที่ API ต่อบัญชี
BEGIN TRY

BEGIN TRAN;

-- DropTable
DROP TABLE [dbo].[LoginAttempt];

-- CreateTable
CREATE TABLE [dbo].[SystemErrorLog] (
    [ID] BIGINT,
    [ErrorDateTime] DATETIME,
    [ErrorLevel] NVARCHAR(500),
    [ModuleName] NVARCHAR(500),
    [FunctionName] NVARCHAR(500),
    [ErrorCode] NVARCHAR(500),
    [ErrorMessage] NVARCHAR(500),
    [ReferenceType] NVARCHAR(500),
    [ReferenceID] NVARCHAR(300),
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME
);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

