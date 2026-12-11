-- ImportFileDetail ตาม DDL ของ SA (30 พ.ย. 2569): รายการในไฟล์นำเข้า 1 แถว = 1 วัน x 1 รอบ x 1 ช่อง
-- YCSDB มีตารางนี้แล้ว (SA สร้างเอง) จึงสร้างเฉพาะฐานข้อมูลที่ยังไม่มี และไม่แก้ตารางของ SA
-- ชื่อคอลัมน์ RoudStartTime / RoudEndTime สะกดตาม DDL ของ SA
BEGIN TRY

BEGIN TRAN;

IF OBJECT_ID(N'[dbo].[ImportFileDetail]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[ImportFileDetail] (
        [ID] BIGINT NOT NULL IDENTITY(1,1),
        [ImportFileNo] VARCHAR(13),
        [CusType] NVARCHAR(100),
        [UsageDate] DATE,
        [Name] NVARCHAR(1000),
        [ParkingID] BIGINT,
        [ParkingName] NVARCHAR(500),
        [Slot] NVARCHAR(30),
        [Round] NVARCHAR(30),
        [RoudStartTime] TIME,
        [RoudEndTime] TIME,
        [RoundSequence] INT,
        [LaborCode] VARCHAR(20),
        [CoatNo] INT,
        [Telephone] NVARCHAR(200),
        [Remark] NVARCHAR(500),
        [CRMExtractDateTime] DATETIME,
        [UserCodeOnlineOA_DMP] NVARCHAR(50),
        [UserCodeOnlineOA_INSE] NVARCHAR(50),
        [Is_Active] BIT,
        [CreatedBy] NVARCHAR(30),
        [CreatedDate] DATETIME,
        CONSTRAINT [ImportFileDetail_pkey] PRIMARY KEY CLUSTERED ([ID])
    );
END

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
