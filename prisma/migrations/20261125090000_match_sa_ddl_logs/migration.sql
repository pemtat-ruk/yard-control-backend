-- ปรับ AuditLog / NotificationLog / NotificationSetting ให้ตรง DDL ของ SA (25 พ.ย. 2569) และเพิ่ม NotificationSettingRole
-- ย้ายข้อมูลเดิมไปคอลัมน์ใหม่ก่อนลบคอลัมน์เดิม
BEGIN TRY

BEGIN TRAN;

-- ───────── NotificationSetting: RecipientType → NotiChannel + ชนิดที่ยังไม่มีแถว ─────────
ALTER TABLE [dbo].[NotificationSetting] ADD [NotiChannel] NVARCHAR(30);
EXEC('UPDATE [dbo].[NotificationSetting] SET [NotiChannel] = N''WEB''');
ALTER TABLE [dbo].[NotificationSetting] DROP COLUMN [RecipientType];

EXEC('
INSERT INTO [dbo].[NotificationSetting] ([NotiType], [NotiName_TH], [NotiChannel], [NotiBeforeMinute], [EffectiveDate], [Is_Active], [CreateBy], [CreateDate])
SELECT v.[NotiType], v.[NotiName_TH], N''WEB'', NULL, ''2026-01-01'', 1, N''system'', CURRENT_TIMESTAMP
FROM (VALUES
  (N''BOOKING_CANCELLED'', N''แจ้งลูกค้าเมื่อการจองถูกยกเลิกเพราะเกินกำหนดชำระ''),
  (N''FINE_ISSUED'', N''แจ้งลูกค้าเมื่อถูกบันทึกค่าปรับ'')
) AS v([NotiType], [NotiName_TH])
WHERE NOT EXISTS (SELECT 1 FROM [dbo].[NotificationSetting] s WHERE s.[NotiType] = v.[NotiType])
');

CREATE TABLE [dbo].[NotificationSettingRole] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [NotiID] BIGINT,
    [RoleID] BIGINT,
    [Is_Active] BIT CONSTRAINT [NotificationSettingRole_Is_Active_df] DEFAULT 1,
    [CreateBy] NVARCHAR(30),
    [CreateDate] DATETIME CONSTRAINT [NotificationSettingRole_CreateDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [NotificationSettingRole_pkey] PRIMARY KEY CLUSTERED ([ID])
);

-- ───────── NotificationLog ─────────
ALTER TABLE [dbo].[NotificationLog] DROP CONSTRAINT [NotificationLog_Type_check];
ALTER TABLE [dbo].[NotificationLog] DROP CONSTRAINT [NotificationLog_RecipientType_check];
DROP INDEX [NotificationLog_DedupeKey_key] ON [dbo].[NotificationLog];
DROP INDEX [NotificationLog_RecipientType_RecipientCode_ReadAt_idx] ON [dbo].[NotificationLog];

ALTER TABLE [dbo].[NotificationLog] ADD [NotiID] BIGINT,
[TransID] VARCHAR(20),
[TransDetailID] BIGINT,
[PrimaryRecipientID] NVARCHAR(30),
[NotiDateTime] DATETIME,
[NotiMessage] NVARCHAR(max),
[NotiStatus] NVARCHAR(30),
[NotiReason] NVARCHAR(200);

-- ชนิดเดิม → แถวตั้งค่าของชนิดนั้น (แถวแรก); เรื่องที่แจ้งอ่านจาก DedupeKey เดิม ("fine:12" / "...:BK2026-11-0001:...")
EXEC('
UPDATE n SET
  [NotiID] = (SELECT MIN(s.[NotiID]) FROM [dbo].[NotificationSetting] s WHERE s.[NotiType] = CASE n.[Type]
      WHEN ''PARKING_EXPIRING'' THEN ''PARKING_END_CUSTOMER''
      WHEN ''PARKING_OVERTIME'' THEN ''PARKING_END_INSPECTOR''
      ELSE n.[Type] END),
  [TransID] = CASE
      WHEN n.[DedupeKey] LIKE ''fine:%'' THEN (SELECT f.[FineNo] FROM [dbo].[Fine] f WHERE f.[ID] = TRY_CAST(SUBSTRING(n.[DedupeKey], 6, 20) AS BIGINT))
      WHEN PATINDEX(''%BK[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]%'', n.[DedupeKey]) > 0
        THEN SUBSTRING(n.[DedupeKey], PATINDEX(''%BK[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]%'', n.[DedupeKey]), 14)
      ELSE NULL END,
  [TransDetailID] = CASE WHEN n.[DedupeKey] LIKE ''fine:%'' THEN TRY_CAST(SUBSTRING(n.[DedupeKey], 6, 20) AS BIGINT) ELSE NULL END,
  [PrimaryRecipientID] = n.[RecipientCode],
  [NotiDateTime] = n.[CreatedDate],
  [NotiMessage] = n.[Body],
  [NotiStatus] = CASE WHEN n.[ReadAt] IS NULL THEN N''SENT'' ELSE N''READ'' END
FROM [dbo].[NotificationLog] n
');

ALTER TABLE [dbo].[NotificationLog] DROP COLUMN [Body], [DedupeKey], [ReadAt], [RecipientCode], [Title], [Type];
ALTER TABLE [dbo].[NotificationLog] DROP CONSTRAINT [NotificationLog_pkey];
ALTER TABLE [dbo].[NotificationLog] ALTER COLUMN [ID] BIGINT NOT NULL;
ALTER TABLE [dbo].[NotificationLog] ALTER COLUMN [RecipientType] NVARCHAR(30) NULL;
ALTER TABLE [dbo].[NotificationLog] DROP CONSTRAINT [NotificationLog_CreatedDate_df];
ALTER TABLE [dbo].[NotificationLog] ALTER COLUMN [CreatedDate] DATETIME NULL;
ALTER TABLE [dbo].[NotificationLog] ADD CONSTRAINT [NotificationLog_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP FOR [CreatedDate];
ALTER TABLE [dbo].[NotificationLog] ADD CONSTRAINT [NotificationLog_pkey] PRIMARY KEY CLUSTERED ([ID]);

CREATE NONCLUSTERED INDEX [NotificationLog_RecipientType_PrimaryRecipientID_NotiStatus_idx] ON [dbo].[NotificationLog]([RecipientType], [PrimaryRecipientID], [NotiStatus]);
CREATE NONCLUSTERED INDEX [NotificationLog_NotiID_TransID_TransDetailID_idx] ON [dbo].[NotificationLog]([NotiID], [TransID], [TransDetailID]);

-- ───────── AuditLog ─────────
ALTER TABLE [dbo].[AuditLog] DROP CONSTRAINT [AuditLog_Detail_json];
DROP INDEX [AuditLog_CreatedDate_idx] ON [dbo].[AuditLog];
DROP INDEX [AuditLog_Entity_EntityID_idx] ON [dbo].[AuditLog];

ALTER TABLE [dbo].[AuditLog] ADD [UserID] NVARCHAR(30),
[UserType] NVARCHAR(200),
[ActionType] NVARCHAR(200),
[ModuleName] NVARCHAR(200),
[TableName] NVARCHAR(200),
[TransID] VARCHAR(20),
[TransDetailID] BIGINT,
[ActionDetail] NVARCHAR(200),
[OldValue] NVARCHAR(max),
[NewValue] NVARCHAR(max),
[ActionStatus] NVARCHAR(20),
[IPAddress] VARCHAR(100);

EXEC('
UPDATE a SET
  [UserID] = a.[ActorCode],
  [UserType] = CASE
      WHEN a.[ActorCode] IS NULL THEN N''SYSTEM''
      WHEN EXISTS (SELECT 1 FROM [dbo].[CRMCustomer] c WHERE c.[CusId] = a.[ActorCode]) THEN N''CUSTOMER''
      ELSE N''EMPLOYEE'' END,
  [ActionType] = a.[Action],
  [ModuleName] = a.[Entity],
  [TransID] = LEFT(a.[EntityID], 20),
  [NewValue] = a.[Detail],
  [ActionStatus] = N''SUCCESS''
FROM [dbo].[AuditLog] a
');

ALTER TABLE [dbo].[AuditLog] DROP COLUMN [Action], [ActorCode], [Detail], [Entity], [EntityID];
ALTER TABLE [dbo].[AuditLog] DROP CONSTRAINT [AuditLog_pkey];
ALTER TABLE [dbo].[AuditLog] ALTER COLUMN [ID] BIGINT NOT NULL;
ALTER TABLE [dbo].[AuditLog] DROP CONSTRAINT [AuditLog_CreatedDate_df];
ALTER TABLE [dbo].[AuditLog] ALTER COLUMN [CreatedDate] DATETIME NULL;
ALTER TABLE [dbo].[AuditLog] ADD CONSTRAINT [AuditLog_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP FOR [CreatedDate];
ALTER TABLE [dbo].[AuditLog] ADD CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([ID]);

CREATE NONCLUSTERED INDEX [AuditLog_CreatedDate_idx] ON [dbo].[AuditLog]([CreatedDate]);
CREATE NONCLUSTERED INDEX [AuditLog_ActionType_idx] ON [dbo].[AuditLog]([ActionType]);

-- ───────── Foreign keys ─────────
ALTER TABLE [dbo].[NotificationSettingRole] ADD CONSTRAINT [NotificationSettingRole_NotiID_fkey] FOREIGN KEY ([NotiID]) REFERENCES [dbo].[NotificationSetting]([NotiID]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[NotificationLog] ADD CONSTRAINT [NotificationLog_NotiID_fkey] FOREIGN KEY ([NotiID]) REFERENCES [dbo].[NotificationSetting]([NotiID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
