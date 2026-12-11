-- SystemErrorLog.ID: IDENTITY(1,1) + PRIMARY KEY (DDL ของ SA ยังเป็น bigint NULL ไม่มี PK — ส่ง SQL ชุดเดียวกันให้ SA รัน)
-- SQL Server เพิ่ม IDENTITY ให้คอลัมน์เดิมไม่ได้ จึงสร้างตารางใหม่ ย้ายข้อมูล (แถวเดิมที่ ID ว่างได้เลขตามลำดับเวลา) แล้วเปลี่ยนชื่อ
BEGIN TRY
BEGIN TRAN;

CREATE TABLE [dbo].[SystemErrorLog_New] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [ErrorDateTime] DATETIME NULL,
    [ErrorLevel] NVARCHAR(500) NULL,
    [ModuleName] NVARCHAR(500) NULL,
    [FunctionName] NVARCHAR(500) NULL,
    [ErrorCode] NVARCHAR(500) NULL,
    [ErrorMessage] NVARCHAR(500) NULL,
    [ReferenceType] NVARCHAR(500) NULL,
    [ReferenceID] NVARCHAR(300) NULL,
    [CreatedBy] NVARCHAR(30) NULL,
    [CreatedDate] DATETIME NULL,
    CONSTRAINT [SystemErrorLog_pkey] PRIMARY KEY CLUSTERED ([ID])
);

INSERT INTO [dbo].[SystemErrorLog_New]
    ([ErrorDateTime], [ErrorLevel], [ModuleName], [FunctionName], [ErrorCode], [ErrorMessage],
     [ReferenceType], [ReferenceID], [CreatedBy], [CreatedDate])
SELECT [ErrorDateTime], [ErrorLevel], [ModuleName], [FunctionName], [ErrorCode], [ErrorMessage],
       [ReferenceType], [ReferenceID], [CreatedBy], [CreatedDate]
FROM [dbo].[SystemErrorLog]
ORDER BY [ErrorDateTime], [CreatedDate];

DROP TABLE [dbo].[SystemErrorLog];
EXEC sp_rename N'dbo.SystemErrorLog_New', N'SystemErrorLog';

COMMIT TRAN;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRAN;
THROW
END CATCH;
