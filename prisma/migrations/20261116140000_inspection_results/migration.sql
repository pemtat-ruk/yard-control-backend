-- ผลตรวจหน้างานตาม Data Dictionary: เพิ่ม VACATED_TAKEN (รถออก แต่มีรถอื่นจอด) และ WARNING (แจ้งเตือน)
ALTER TABLE [dbo].[SlotInspection] DROP CONSTRAINT [SlotInspection_Result_check];
ALTER TABLE [dbo].[SlotInspection] ADD CONSTRAINT [SlotInspection_Result_check] CHECK ([Result] IN ('VACATED', 'VACATED_TAKEN', 'WARNING', 'STILL_PARKED'));
