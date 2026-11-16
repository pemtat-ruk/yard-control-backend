-- สถานะช่องจอดตามการใช้งาน + ประวัติ + งานตรวจหน้างาน (ParkingSlotStatusTrans / History / ParkingInspection ตาม Data Dictionary)
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[ParkingSlotStatusTrans] (
    [SlotStatusTransID] BIGINT NOT NULL IDENTITY(1,1),
    [ParkingSlotID] BIGINT NOT NULL,
    [RoundID] BIGINT NOT NULL,
    [BookingDetailID] BIGINT NOT NULL,
    [SlotStatusID] BIGINT NOT NULL,
    [StatusStartDateTime] DATETIME NOT NULL,
    [Remark] NVARCHAR(500),
    [CreatedBy] NVARCHAR(30) NOT NULL,
    [CreatedDate] DATETIME NOT NULL CONSTRAINT [ParkingSlotStatusTrans_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ParkingSlotStatusTrans_pkey] PRIMARY KEY CLUSTERED ([SlotStatusTransID]),
    CONSTRAINT [ParkingSlotStatusTrans_BookingDetailID_key] UNIQUE NONCLUSTERED ([BookingDetailID])
);

-- CreateTable
CREATE TABLE [dbo].[ParkingSlotStatusTransHistory] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [SlotStatusTransID] BIGINT NOT NULL,
    [ParkingSlotID] BIGINT NOT NULL,
    [RoundID] BIGINT NOT NULL,
    [BookingDetailID] BIGINT NOT NULL,
    [OldSlotStatusID] BIGINT NOT NULL,
    [NewSlotStatusID] BIGINT NOT NULL,
    [StatusStartDateTime] DATETIME NOT NULL,
    [StatusEndDateTime] DATETIME NOT NULL,
    [Remark] NVARCHAR(500),
    [CreatedBy] NVARCHAR(30) NOT NULL,
    [CreatedDate] DATETIME NOT NULL CONSTRAINT [ParkingSlotStatusTransHistory_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ParkingSlotStatusTransHistory_pkey] PRIMARY KEY CLUSTERED ([ID])
);

-- CreateTable
CREATE TABLE [dbo].[ParkingInspection] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [SlotStatusTransID] BIGINT NOT NULL,
    [NotificationDateTime] DATETIME NOT NULL,
    [InspectionResult] VARCHAR(20),
    [InspectionAction] VARCHAR(20),
    [InspectedDateTime] DATETIME,
    [FineNo] VARCHAR(13),
    [Remark] NVARCHAR(500),
    [CreatedBy] NVARCHAR(30) NOT NULL,
    [CreatedDate] DATETIME NOT NULL CONSTRAINT [ParkingInspection_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    [InspectionStatus] VARCHAR(20) NOT NULL CONSTRAINT [ParkingInspection_InspectionStatus_df] DEFAULT 'WAITING',
    [UpdateBy] NVARCHAR(30),
    [UpdateDate] DATETIME,
    CONSTRAINT [ParkingInspection_pkey] PRIMARY KEY CLUSTERED ([ID]),
    CONSTRAINT [ParkingInspection_SlotStatusTransID_key] UNIQUE NONCLUSTERED ([SlotStatusTransID])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingSlotStatusTrans_ParkingSlotID_idx] ON [dbo].[ParkingSlotStatusTrans]([ParkingSlotID]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingSlotStatusTrans_SlotStatusID_idx] ON [dbo].[ParkingSlotStatusTrans]([SlotStatusID]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingSlotStatusTransHistory_SlotStatusTransID_idx] ON [dbo].[ParkingSlotStatusTransHistory]([SlotStatusTransID]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ParkingInspection_InspectionStatus_idx] ON [dbo].[ParkingInspection]([InspectionStatus]);

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTrans] ADD CONSTRAINT [ParkingSlotStatusTrans_ParkingSlotID_fkey] FOREIGN KEY ([ParkingSlotID]) REFERENCES [dbo].[ParkingSlot]([ParkingSlotID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTrans] ADD CONSTRAINT [ParkingSlotStatusTrans_RoundID_fkey] FOREIGN KEY ([RoundID]) REFERENCES [dbo].[BookingRound]([RoundID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTrans] ADD CONSTRAINT [ParkingSlotStatusTrans_BookingDetailID_fkey] FOREIGN KEY ([BookingDetailID]) REFERENCES [dbo].[BookingDetail]([BookingDetailID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTrans] ADD CONSTRAINT [ParkingSlotStatusTrans_SlotStatusID_fkey] FOREIGN KEY ([SlotStatusID]) REFERENCES [dbo].[ParkingSlotStatus]([ID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingSlotStatusTransHistory] ADD CONSTRAINT [ParkingSlotStatusTransHistory_SlotStatusTransID_fkey] FOREIGN KEY ([SlotStatusTransID]) REFERENCES [dbo].[ParkingSlotStatusTrans]([SlotStatusTransID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ParkingInspection] ADD CONSTRAINT [ParkingInspection_SlotStatusTransID_fkey] FOREIGN KEY ([SlotStatusTransID]) REFERENCES [dbo].[ParkingSlotStatusTrans]([SlotStatusTransID]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
