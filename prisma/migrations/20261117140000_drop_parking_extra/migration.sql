-- เลิกใช้ ParkingExtra (ไม่มีใน DDL ของ SA): ป้ายช่องใช้ชื่อลาน (Screen Design), เรียงลานตาม ParkingID,
-- ลบลาน = Parking.Is_Active 0, ปิดลาน = ParkingSlotControl CLOSED ทุกช่อง (Reason '[ปิดลาน]')
BEGIN TRY
BEGIN TRAN;

-- ลานที่ปิดอยู่ (Is_Active 0 แต่ยังไม่ถูกลบ) → ปิดทุกช่องด้วย ParkingSlotControl แล้วกลับเป็น Is_Active 1
INSERT INTO [dbo].[ParkingSlotControl] ([ParkingSlotID], [SlotStatusCode], [StartDateTime], [Reason], [Is_Active], [CreatedBy], [CreatedDate])
SELECT s.[ParkingSlotID], N'CLOSED', CURRENT_TIMESTAMP, N'[ปิดลาน]', 1, N'SYSTEM', CURRENT_TIMESTAMP
FROM [dbo].[ParkingSlot] s
JOIN [dbo].[Parking] p ON p.[ParkingID] = s.[ParkingID]
JOIN [dbo].[ParkingExtra] e ON e.[ParkingID] = p.[ParkingID]
WHERE p.[Is_Active] = 0 AND e.[DeletedAt] IS NULL AND s.[Is_Active] = 1;
UPDATE p SET [Is_Active] = 1
FROM [dbo].[Parking] p JOIN [dbo].[ParkingExtra] e ON e.[ParkingID] = p.[ParkingID]
WHERE p.[Is_Active] = 0 AND e.[DeletedAt] IS NULL;

-- ลานที่ลบแล้ว → Is_Active 0
UPDATE p SET [Is_Active] = 0
FROM [dbo].[Parking] p JOIN [dbo].[ParkingExtra] e ON e.[ParkingID] = p.[ParkingID]
WHERE e.[DeletedAt] IS NOT NULL;

DROP TABLE [dbo].[ParkingExtra];

COMMIT TRAN;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRAN;
THROW
END CATCH;
