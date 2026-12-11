-- CRMCustomer.CreatedBy / UpdatedBy: varchar(500) ตาม DDL ของ SA (เดิม nvarchar(30)) — ค่าเดิมเป็นรหัสพนักงาน/ลูกค้า ตัวอักษรอังกฤษและตัวเลข
ALTER TABLE [dbo].[CRMCustomer] ALTER COLUMN [CreatedBy] VARCHAR(500) NULL;
ALTER TABLE [dbo].[CRMCustomer] ALTER COLUMN [UpdatedBy] VARCHAR(500) NULL;
