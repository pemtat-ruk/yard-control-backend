-- NotificationSetting.NotiType: varchar(100) ตาม DDL ที่ SA ปรับ (เดิม SA กำหนด 10 สั้นกว่ารหัส PARKING_END_CUSTOMER)
-- ยังบังคับต้องมีค่า: ระบบใช้รหัสนี้หาประเภทการแจ้งเตือน
DROP INDEX [NotificationSetting_NotiType_EffectiveDate_idx] ON [dbo].[NotificationSetting];
ALTER TABLE [dbo].[NotificationSetting] ALTER COLUMN [NotiType] VARCHAR(100) NOT NULL;
CREATE NONCLUSTERED INDEX [NotificationSetting_NotiType_EffectiveDate_idx] ON [dbo].[NotificationSetting]([NotiType], [EffectiveDate]);
