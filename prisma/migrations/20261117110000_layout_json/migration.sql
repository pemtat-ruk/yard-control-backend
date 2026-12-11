-- ตาม DDL ของ SA (17 พ.ย. 2569): ParkingLayoutVersion.LayoutJson เก็บรูปผังต่อเวอร์ชัน, NotificationSetting.NotiType เป็น nvarchar(100)
-- ย้ายรูปผังจาก ParkingExtra.Layout ไปทุกเวอร์ชันของลานนั้นก่อนลบคอลัมน์เดิม (ลานที่ไม่เคยแก้ผัง = ว่าง ใช้ผังตั้งต้นของลาน)
BEGIN TRY
BEGIN TRAN;

DROP INDEX [NotificationSetting_NotiType_EffectiveDate_idx] ON [dbo].[NotificationSetting];
ALTER TABLE [dbo].[NotificationSetting] ALTER COLUMN [NotiType] NVARCHAR(100) NOT NULL;
CREATE NONCLUSTERED INDEX [NotificationSetting_NotiType_EffectiveDate_idx] ON [dbo].[NotificationSetting]([NotiType], [EffectiveDate]);

ALTER TABLE [dbo].[ParkingLayoutVersion] ADD [LayoutJson] NVARCHAR(max);
EXEC(N'UPDATE v SET [LayoutJson] = e.[Layout]
  FROM [dbo].[ParkingLayoutVersion] v JOIN [dbo].[ParkingExtra] e ON e.[ParkingID] = v.[ParkingID]');
ALTER TABLE [dbo].[ParkingExtra] DROP COLUMN [Layout];

COMMIT TRAN;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRAN;
THROW
END CATCH;
