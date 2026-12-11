-- ParkingLayoutVersion = เวอร์ชันผังช่องตามแบบ SA (ไม่เก็บชุดรอบแล้ว: BookingRound มี EffectiveDate ของตัวเอง)
-- ParkingLayoutSlot = ช่องในผังของแต่ละเวอร์ชัน (แถว + ลำดับ) — แถวของเวอร์ชันเดิมเติมโดย LayoutService ตอนเริ่มระบบ
BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[ParkingLayoutVersion] DROP COLUMN [RoundNo];
ALTER TABLE [dbo].[ParkingLayoutVersion] ADD [RowsCount] INT,
[SlotsCount] INT;

-- CreateTable
CREATE TABLE [dbo].[ParkingLayoutSlot] (
    [ParkingLayoutSlotID] BIGINT NOT NULL IDENTITY(1,1),
    [ParkingLayoutID] BIGINT,
    [ParkingSlotID] BIGINT,
    [PrefixRowCode] NCHAR(5),
    [RowSequence] INT,
    [SlotSequence] INT,
    [SlotCode] NVARCHAR(30),
    [Is_Active] BIT CONSTRAINT [ParkingLayoutSlot_Is_Active_df] DEFAULT 1,
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME CONSTRAINT [ParkingLayoutSlot_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ParkingLayoutSlot_pkey] PRIMARY KEY CLUSTERED ([ParkingLayoutSlotID])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingLayoutSlot_ParkingLayoutID_idx] ON [dbo].[ParkingLayoutSlot]([ParkingLayoutID]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingLayoutSlot_ParkingSlotID_idx] ON [dbo].[ParkingLayoutSlot]([ParkingSlotID]);

-- AddForeignKey
ALTER TABLE [dbo].[ParkingLayoutSlot] ADD CONSTRAINT [ParkingLayoutSlot_ParkingLayoutID_fkey] FOREIGN KEY ([ParkingLayoutID]) REFERENCES [dbo].[ParkingLayoutVersion]([ParkingLayoutID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingLayoutSlot] ADD CONSTRAINT [ParkingLayoutSlot_ParkingSlotID_fkey] FOREIGN KEY ([ParkingSlotID]) REFERENCES [dbo].[ParkingSlot]([ParkingSlotID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

