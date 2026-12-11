-- DocumentRunnings.Prefix: char(2) → char(4) ตาม DDL ของ SA — รหัสเดิม (BK, R, F) และเลขที่เอกสารไม่เปลี่ยน
ALTER TABLE [dbo].[DocumentRunnings] DROP CONSTRAINT [DocumentRunnings_Prefix_Year_Month_key];
ALTER TABLE [dbo].[DocumentRunnings] ALTER COLUMN [Prefix] CHAR(4) NOT NULL;
ALTER TABLE [dbo].[DocumentRunnings] ADD CONSTRAINT [DocumentRunnings_Prefix_Year_Month_key] UNIQUE NONCLUSTERED ([Prefix], [Year], [Month]);
