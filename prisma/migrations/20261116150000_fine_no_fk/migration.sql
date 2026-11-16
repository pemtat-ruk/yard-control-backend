-- Fine.FineNo เป็น varchar(13) ตาม Data Dictionary และ ParkingInspection.FineNo อ้างถึง Fine.FineNo (FK)
BEGIN TRY

BEGIN TRAN;

-- DropIndex
ALTER TABLE [dbo].[Fine] DROP CONSTRAINT [Fine_FineNo_key];

-- AlterTable
ALTER TABLE [dbo].[Fine] ALTER COLUMN [FineNo] VARCHAR(13) NOT NULL;

-- CreateIndex
ALTER TABLE [dbo].[Fine] ADD CONSTRAINT [Fine_FineNo_key] UNIQUE NONCLUSTERED ([FineNo]);

-- AddForeignKey
ALTER TABLE [dbo].[ParkingInspection] ADD CONSTRAINT [ParkingInspection_FineNo_fkey] FOREIGN KEY ([FineNo]) REFERENCES [dbo].[Fine]([FineNo]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
