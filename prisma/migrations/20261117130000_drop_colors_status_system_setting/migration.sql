-- เลิกใช้ตารางของเราที่ไม่มีใน DDL ของ SA
-- ColorsStatus: ไม่มีโค้ดใช้ (สถานะช่องอยู่ใน ParkingSlotStatus) / SystemSetting: รหัสนำหน้าธุรกรรมย้ายไปตั้งที่ env TRANSACTION_PREFIX
DROP TABLE [dbo].[ColorsStatus];
DROP TABLE [dbo].[SystemSetting];
