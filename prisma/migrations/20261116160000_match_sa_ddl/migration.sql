-- ให้ชื่อและชนิดคอลัมน์ตรงกับ DDL จริงของ SA (YCSDB 16 พ.ย. 2569) — เปลี่ยนชื่อด้วย sp_rename ข้อมูลเดิมไม่หาย
BEGIN TRY
BEGIN TRAN;

-- ParkingSlotStatus: ชื่อคอลัมน์ตาม SA + สีแยกลูกค้า/พนักงาน
EXEC sp_rename 'dbo.ParkingSlotStatus.ID', 'SlotStatusID', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.StatusCode', 'SlotStatusCode', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.StatusName_TH', 'SlotStatus_Th', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.StatusName_EN', 'SlotStatus_Eh', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.Color_Th', 'CusColor_Th', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.Color_En', 'CusColor_En', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.HtmlColorCode', 'CusColorCode', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.CreatedBy', 'CreateBy', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus.CreatedDate', 'CreateDate', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlotStatus_CreatedDate_df', 'ParkingSlotStatus_CreateDate_df', 'OBJECT';
EXEC sp_rename 'dbo.ParkingSlotStatus_StatusCode_key', 'ParkingSlotStatus_SlotStatusCode_key', 'OBJECT';
ALTER TABLE [dbo].[ParkingSlotStatus] ALTER COLUMN [CusColor_Th] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[ParkingSlotStatus] ALTER COLUMN [CusColor_En] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[ParkingSlotStatus] ALTER COLUMN [CusColorCode] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[ParkingSlotStatus] ADD [EmpColor_Th] NVARCHAR(100) NULL, [EmpColor_En] NVARCHAR(100) NULL, [EmpColorCode] NVARCHAR(100) NULL;

-- ParkingSlot: Slot → SlotCode
EXEC sp_rename 'dbo.ParkingSlot.Slot', 'SlotCode', 'COLUMN';
EXEC sp_rename 'dbo.ParkingSlot_ParkingID_Slot_key', 'ParkingSlot_ParkingID_SlotCode_key', 'OBJECT';

-- Accounts_Roles: CreatedBy/CreatedDate → CreateBy/CreateDate
EXEC sp_rename 'dbo.Accounts_Roles.CreatedBy', 'CreateBy', 'COLUMN';
EXEC sp_rename 'dbo.Accounts_Roles.CreatedDate', 'CreateDate', 'COLUMN';
EXEC sp_rename 'dbo.Accounts_Roles_CreatedDate_df', 'Accounts_Roles_CreateDate_df', 'OBJECT';

-- NotificationSetting: ไม่มี RoleID ใน DDL (ผู้รับดูจาก RecipientType)
ALTER TABLE [dbo].[NotificationSetting] DROP COLUMN [RoleID];

-- Permission_Actions: ไม่มี Is_Active, ActionCode nvarchar(200), ActionName nvarchar(200)
ALTER TABLE [dbo].[Permission_Actions] DROP CONSTRAINT [Permission_Actions_Is_Active_df];
ALTER TABLE [dbo].[Permission_Actions] DROP COLUMN [Is_Active];
ALTER TABLE [dbo].[Permission_Actions] DROP CONSTRAINT [Permission_Actions_ActionCode_key];
ALTER TABLE [dbo].[Permission_Actions] ALTER COLUMN [ActionCode] NVARCHAR(200) NOT NULL;
ALTER TABLE [dbo].[Permission_Actions] ADD CONSTRAINT [Permission_Actions_ActionCode_key] UNIQUE NONCLUSTERED ([ActionCode]);
ALTER TABLE [dbo].[Permission_Actions] ALTER COLUMN [ActionName] NVARCHAR(200) NULL;

-- Menu_Sub_Groups: ชนิด/ความยาวตาม DDL และไม่มี UpdatedBy/UpdatedDate
ALTER TABLE [dbo].[Menu_Sub_Groups] ALTER COLUMN [Menu_Sub_Name_En] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[Menu_Sub_Groups] ALTER COLUMN [Route_Path] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[Menu_Sub_Groups] ALTER COLUMN [Icon] NVARCHAR(200) NULL;
ALTER TABLE [dbo].[Menu_Sub_Groups] ALTER COLUMN [CreatedBy] NVARCHAR(50) NULL;
ALTER TABLE [dbo].[Menu_Sub_Groups] DROP COLUMN [UpdatedBy], [UpdatedDate];

-- PaymentStatus.PaymentStatus: char(1)
ALTER TABLE [dbo].[PaymentStatus] DROP CONSTRAINT [PaymentStatus_PaymentStatus_key];
ALTER TABLE [dbo].[PaymentStatus] ALTER COLUMN [PaymentStatus] CHAR(1) NOT NULL;
ALTER TABLE [dbo].[PaymentStatus] ADD CONSTRAINT [PaymentStatus_PaymentStatus_key] UNIQUE NONCLUSTERED ([PaymentStatus]);

-- สีพนักงานเริ่มจากสีเดิม; สงวนสิทธิ์: ลูกค้าเห็นดำ (เหมือนปิด) พนักงานเห็นฟ้า ตาม Master data ของ SA
-- (EXEC: คอลัมน์ที่เพิ่งเพิ่มใช้ได้ใน batch ถัดไปเท่านั้น)
EXEC(N'UPDATE [dbo].[ParkingSlotStatus] SET [EmpColor_Th] = [CusColor_Th], [EmpColor_En] = [CusColor_En], [EmpColorCode] = [CusColorCode]');
EXEC(N'UPDATE [dbo].[ParkingSlotStatus] SET [CusColor_Th] = N''ดำ'', [CusColor_En] = N''Black'', [CusColorCode] = N''#000000'' WHERE [SlotStatusCode] = N''RESERVED''');

COMMIT TRAN;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRAN;
THROW
END CATCH;
