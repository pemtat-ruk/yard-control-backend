-- ชนิดแจ้งเตือนเพิ่ม 11 ธ.ค. 2569 (เพิ่มแถวตั้งค่า ไม่เปลี่ยนโครงตาราง):
--   OVERTIME_WARNING  = ผู้ตรวจพบจอดเกินเวลาแล้วเลือก "แจ้งเตือน" → แจ้งผู้จองให้ย้ายรถ
--   PAYMENT_SUCCESS   = ชำระค่าจองสำเร็จ → แจ้งผู้จอง (ผลจาก Gateway อาจมาช้า)
--   PAYMENT_UNMATCHED = เงินเข้าแต่ระบบรับไม่ได้ (หลัง QR หมดเวลา / ยอดไม่ตรง) → แจ้งฝ่ายบริการลูกค้า
-- ผู้รับฝั่งพนักงานของ PAYMENT_UNMATCHED: กลุ่ม Admin Staff และ Admin Manager (แก้ใน NotificationSettingRole ได้)
BEGIN TRY

BEGIN TRAN;

INSERT INTO [dbo].[NotificationSetting] ([NotiType], [NotiName_TH], [NotiChannel], [NotiBeforeMinute], [EffectiveDate], [Is_Active], [CreateBy], [CreateDate])
SELECT v.[NotiType], v.[NotiName_TH], N'WEB', NULL, '2026-01-01', 1, N'system', CURRENT_TIMESTAMP
FROM (VALUES
  (N'OVERTIME_WARNING', N'แจ้งลูกค้าเมื่อผู้ตรวจพบจอดเกินเวลา ให้ย้ายรถ'),
  (N'PAYMENT_SUCCESS', N'แจ้งลูกค้าเมื่อชำระค่าจองสำเร็จ'),
  (N'PAYMENT_UNMATCHED', N'แจ้งฝ่ายบริการลูกค้าเมื่อเงินเข้าแต่ระบบรับไม่ได้')
) AS v([NotiType], [NotiName_TH])
WHERE NOT EXISTS (SELECT 1 FROM [dbo].[NotificationSetting] s WHERE s.[NotiType] = v.[NotiType]);

INSERT INTO [dbo].[NotificationSettingRole] ([NotiID], [RoleID], [Is_Active], [CreateBy], [CreateDate])
SELECT s.[NotiID], r.[RoleID], 1, N'system', CURRENT_TIMESTAMP
FROM [dbo].[NotificationSetting] s
JOIN [dbo].[Roles] r ON r.[RoleName] IN (N'Admin Staff', N'Admin Manager')
WHERE s.[NotiType] = N'PAYMENT_UNMATCHED'
  AND NOT EXISTS (
    SELECT 1 FROM [dbo].[NotificationSettingRole] x WHERE x.[NotiID] = s.[NotiID] AND x.[RoleID] = r.[RoleID]
  );

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
