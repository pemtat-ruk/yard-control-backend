-- PushSubscription: เครื่องที่เปิดแจ้งเตือนถึงเครื่อง (Web Push) — เพิ่ม 11 ธ.ค. 2569
-- ตารางใหม่ ไม่แตะตารางเดิม
BEGIN TRY

BEGIN TRAN;

IF OBJECT_ID(N'dbo.PushSubscription', N'U') IS NULL
    CREATE TABLE [dbo].[PushSubscription] (
        [ID] BIGINT NOT NULL IDENTITY(1,1),
        [UserID] NVARCHAR(30) NOT NULL,
        [Endpoint] NVARCHAR(1000) NOT NULL,
        [EndpointHash] CHAR(64) NOT NULL,
        [P256dh] VARCHAR(200) NOT NULL,
        [Auth] VARCHAR(100) NOT NULL,
        [CreatedDate] DATETIME NOT NULL CONSTRAINT [PushSubscription_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT [PushSubscription_pkey] PRIMARY KEY CLUSTERED ([ID]),
        CONSTRAINT [PushSubscription_EndpointHash_key] UNIQUE NONCLUSTERED ([EndpointHash])
    );

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'PushSubscription_UserID_idx' AND object_id = OBJECT_ID(N'[dbo].[PushSubscription]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [PushSubscription_UserID_idx] ON [dbo].[PushSubscription]([UserID]);');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
