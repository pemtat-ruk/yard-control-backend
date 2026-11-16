-- ประวัติสถานะช่องจอด: FK ครบตาม Data Dictionary (ช่อง รอบ รายการจอง สถานะเดิม/ใหม่)
BEGIN TRY

BEGIN TRAN;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_ParkingSlotID_fkey] FOREIGN KEY ([ParkingSlotID]) REFERENCES [dbo].[ParkingSlot]([ParkingSlotID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_RoundID_fkey] FOREIGN KEY ([RoundID]) REFERENCES [dbo].[BookingRound]([RoundID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_BookingDetailID_fkey] FOREIGN KEY ([BookingDetailID]) REFERENCES [dbo].[BookingDetail]([BookingDetailID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_OldSlotStatusID_fkey] FOREIGN KEY ([OldSlotStatusID]) REFERENCES [dbo].[ParkingSlotStatus]([ID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_NewSlotStatusID_fkey] FOREIGN KEY ([NewSlotStatusID]) REFERENCES [dbo].[ParkingSlotStatus]([ID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
