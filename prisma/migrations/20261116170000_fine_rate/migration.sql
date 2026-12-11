-- Fine ตาม DDL ของ SA + ตาราง FineRate (อัตราค่าปรับ OVERTIME = บาทต่อรอบที่เกิน)
-- ย้ายข้อมูลก่อนลบคอลัมน์เดิม: IssuedBy → CreatedBy, Reason (วิธีคิด) → Description,
-- PaymentID → PaymentTransaction.FineID, สถานะชำระ → Fine.PaymentStatus (W/P), CusId ดูจากใบจองแทน
BEGIN TRY
BEGIN TRAN;

-- FineRate + อัตราตั้งต้น 200 บาทต่อรอบ (= ราคา 100 บาทต่อรอบ × 2 เท่าที่ใช้อยู่เดิม)
CREATE TABLE [dbo].[FineRate] (
    [FineRateID] BIGINT NOT NULL IDENTITY(1,1),
    [FineCategory] NVARCHAR(100),
    [FineAmount] DECIMAL(10,2),
    [Is_Active] BIT NOT NULL CONSTRAINT [FineRate_Is_Active_df] DEFAULT 1,
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME CONSTRAINT [FineRate_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [FineRate_pkey] PRIMARY KEY CLUSTERED ([FineRateID])
);
CREATE NONCLUSTERED INDEX [FineRate_FineCategory_Is_Active_idx] ON [dbo].[FineRate]([FineCategory], [Is_Active]);
INSERT INTO [dbo].[FineRate] ([FineCategory], [FineAmount], [Is_Active], [CreatedBy]) VALUES (N'OVERTIME', 200.00, 1, N'SYSTEM');

-- คอลัมน์ใหม่ของ Fine (CreatedBy ยังว่างได้จนกว่าจะคัดลอกข้อมูล)
ALTER TABLE [dbo].[Fine] ADD
    [NotiID] BIGINT,
    [FineRateID] BIGINT,
    [Description] NVARCHAR(500),
    [PaymentStatus] CHAR(1) NOT NULL CONSTRAINT [Fine_PaymentStatus_df] DEFAULT 'W',
    [ApprovedBy] NVARCHAR(30),
    [ApprovedDate] DATETIME,
    [CreatedBy] NVARCHAR(30),
    [Is_Active] BIT NOT NULL CONSTRAINT [Fine_Is_Active_df] DEFAULT 1,
    [UpdatedBy] NVARCHAR(30),
    [UpdatedDate] DATETIME;
ALTER TABLE [dbo].[PaymentTransaction] ADD [FineID] BIGINT;

-- คัดลอกข้อมูลเดิม (EXEC: คอลัมน์ที่เพิ่งเพิ่มใช้ได้ใน batch ถัดไปเท่านั้น)
EXEC(N'UPDATE f SET
    [CreatedBy] = f.[IssuedBy],
    [Description] = f.[Reason],
    [FineRateID] = (SELECT TOP 1 [FineRateID] FROM [dbo].[FineRate] WHERE [FineCategory] = N''OVERTIME''),
    [PaymentStatus] = CASE WHEN p.[Status] = ''PAID'' THEN ''P'' ELSE ''W'' END
  FROM [dbo].[Fine] f LEFT JOIN [dbo].[PaymentTransaction] p ON p.[ID] = f.[PaymentID]');
EXEC(N'UPDATE p SET [FineID] = f.[ID] FROM [dbo].[PaymentTransaction] p JOIN [dbo].[Fine] f ON f.[PaymentID] = p.[ID]');
ALTER TABLE [dbo].[Fine] ALTER COLUMN [Reason] NVARCHAR(500) NULL;
EXEC(N'UPDATE [dbo].[Fine] SET [Reason] = NULL');
EXEC(N'ALTER TABLE [dbo].[Fine] ALTER COLUMN [CreatedBy] NVARCHAR(30) NOT NULL');

-- ลบคอลัมน์ที่ไม่มีใน DDL ของ SA
ALTER TABLE [dbo].[Fine] DROP CONSTRAINT [Fine_PaymentID_fkey];
DROP INDEX [Fine_PaymentID_key] ON [dbo].[Fine];
DROP INDEX [Fine_CusId_idx] ON [dbo].[Fine];
ALTER TABLE [dbo].[Fine] DROP COLUMN [CusId], [IssuedBy], [PaymentID];

-- ID: int → bigint, CreatedDate: datetime2 → datetime
ALTER TABLE [dbo].[Fine] DROP CONSTRAINT [Fine_pkey];
ALTER TABLE [dbo].[Fine] ALTER COLUMN [ID] BIGINT NOT NULL;
ALTER TABLE [dbo].[Fine] ADD CONSTRAINT [Fine_pkey] PRIMARY KEY CLUSTERED ([ID]);
ALTER TABLE [dbo].[Fine] DROP CONSTRAINT [Fine_CreatedDate_df];
ALTER TABLE [dbo].[Fine] ALTER COLUMN [CreatedDate] DATETIME NOT NULL;
ALTER TABLE [dbo].[Fine] ADD CONSTRAINT [Fine_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP FOR [CreatedDate];

-- index + FK
CREATE NONCLUSTERED INDEX [Fine_PaymentStatus_idx] ON [dbo].[Fine]([PaymentStatus]);
CREATE NONCLUSTERED INDEX [PaymentTransaction_FineID_idx] ON [dbo].[PaymentTransaction]([FineID]);
ALTER TABLE [dbo].[PaymentTransaction] ADD CONSTRAINT [PaymentTransaction_FineID_fkey] FOREIGN KEY ([FineID]) REFERENCES [dbo].[Fine]([ID]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[Fine] ADD CONSTRAINT [Fine_FineRateID_fkey] FOREIGN KEY ([FineRateID]) REFERENCES [dbo].[FineRate]([FineRateID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRAN;
THROW
END CATCH;
