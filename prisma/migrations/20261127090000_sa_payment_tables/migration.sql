-- PaymentTransaction / PaymentTransactionDetail / PaymentGatewayAPISetting ตาม DDL ของ SA (27 พ.ย. 2569)
-- สร้างตารางใหม่แล้วย้ายข้อมูลเดิม (ID เดิมคงไว้ เลขใบเสร็จ RC######## จึงไม่เปลี่ยน):
--   BookingNo / FineID → TransID (BookingNo หรือ FineNo), Purpose → TransType, Status → TransStatus
--   GatewayRef ข้อความ → QRRefNo ตัวเลข (ตัวเลขในเลขธุรกรรม) และ PaymentScheduleItem → PaymentTransactionDetail
BEGIN TRY

BEGIN TRAN;

SELECT * INTO #OldPayment FROM [dbo].[PaymentTransaction];
SELECT * INTO #OldPaymentItem FROM [dbo].[PaymentScheduleItem];

DROP TABLE [dbo].[PaymentScheduleItem];
DROP TABLE [dbo].[PaymentTransaction];

CREATE TABLE [dbo].[PaymentTransaction] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [PaymentTransNo] NVARCHAR(20) NOT NULL,
    [TransID] VARCHAR(20) NOT NULL,
    [TotalAmount] DECIMAL(10,2) NOT NULL,
    [TransType] NVARCHAR(50) NOT NULL,
    [QRRefNo] BIGINT,
    [QRCodeData] NVARCHAR(max),
    [QRCreateDate] DATETIME,
    [QRExpireDate] DATETIME NOT NULL,
    [PaidDateTime] DATETIME,
    [TransStatus] NVARCHAR(20) NOT NULL CONSTRAINT [PaymentTransaction_TransStatus_df] DEFAULT 'PENDING',
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME NOT NULL CONSTRAINT [PaymentTransaction_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PaymentTransaction_pkey] PRIMARY KEY CLUSTERED ([ID]),
    CONSTRAINT [PaymentTransaction_PaymentTransNo_key] UNIQUE NONCLUSTERED ([PaymentTransNo])
);

CREATE TABLE [dbo].[PaymentTransactionDetail] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [PaymentTransNo] NVARCHAR(20) NOT NULL,
    [PayScheduleID] BIGINT NOT NULL,
    [Amont] DECIMAL(10,2) NOT NULL,
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME NOT NULL CONSTRAINT [PaymentTransactionDetail_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PaymentTransactionDetail_pkey] PRIMARY KEY CLUSTERED ([ID]),
    CONSTRAINT [PaymentTransactionDetail_PaymentTransNo_PayScheduleID_key] UNIQUE NONCLUSTERED ([PaymentTransNo],[PayScheduleID])
);

CREATE TABLE [dbo].[PaymentGatewayAPISetting] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [APIKey] NVARCHAR(max),
    [URL] NVARCHAR(max),
    [Is_Active] BIT NOT NULL CONSTRAINT [PaymentGatewayAPISetting_Is_Active_df] DEFAULT 1,
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME CONSTRAINT [PaymentGatewayAPISetting_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    [UpdatedBy] NVARCHAR(30),
    [UpdatedDate] DATETIME,
    CONSTRAINT [PaymentGatewayAPISetting_pkey] PRIMARY KEY CLUSTERED ([ID])
);

EXEC(N'
SET IDENTITY_INSERT [dbo].[PaymentTransaction] ON;
INSERT INTO [dbo].[PaymentTransaction]
  ([ID], [PaymentTransNo], [TransID], [TotalAmount], [TransType], [QRRefNo], [QRCodeData],
   [QRCreateDate], [QRExpireDate], [PaidDateTime], [TransStatus], [CreatedBy], [CreatedDate])
SELECT p.[ID], p.[TransactionNo], COALESCE(p.[BookingNo], f.[FineNo]), p.[Amount], p.[Purpose],
  TRY_CAST(SUBSTRING(p.[TransactionNo], PATINDEX(''%[0-9]%'', p.[TransactionNo]), 50) AS BIGINT),
  p.[QrPayload], p.[CreatedDate], p.[ExpiresAt], p.[PaidAt], p.[Status], COALESCE(b.[CreatedBy], f.[CreatedBy]), p.[CreatedDate]
FROM #OldPayment p
LEFT JOIN [dbo].[Fine] f ON f.[ID] = p.[FineID]
LEFT JOIN [dbo].[BookingHeader] b ON b.[BookingNo] = p.[BookingNo];
SET IDENTITY_INSERT [dbo].[PaymentTransaction] OFF;

INSERT INTO [dbo].[PaymentTransactionDetail] ([PaymentTransNo], [PayScheduleID], [Amont], [CreatedBy], [CreatedDate])
SELECT p.[TransactionNo], i.[PayScheduleID], s.[AmountDue], s.[CreatedBy], p.[CreatedDate]
FROM #OldPaymentItem i
JOIN #OldPayment p ON p.[ID] = i.[PaymentID]
JOIN [dbo].[PaymentSchedule] s ON s.[PayScheduleID] = i.[PayScheduleID];
');

-- QRRefNo ซ้ำได้เฉพาะค่าว่าง (unique ของ SQL Server นับ NULL เป็นค่าเดียวกัน)
-- ผ่าน EXEC: ตารางชื่อเดิมมีอยู่ตอนคอมไพล์ batch จึงอ้างคอลัมน์ใหม่ตรงๆ ไม่ได้
EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [PaymentTransaction_QRRefNo_key] ON [dbo].[PaymentTransaction]([QRRefNo]) WHERE [QRRefNo] IS NOT NULL;');
EXEC(N'CREATE NONCLUSTERED INDEX [PaymentTransaction_TransStatus_QRExpireDate_idx] ON [dbo].[PaymentTransaction]([TransStatus], [QRExpireDate]);');
EXEC(N'CREATE NONCLUSTERED INDEX [PaymentTransaction_TransType_TransID_idx] ON [dbo].[PaymentTransaction]([TransType], [TransID]);');
EXEC(N'CREATE NONCLUSTERED INDEX [PaymentTransactionDetail_PayScheduleID_idx] ON [dbo].[PaymentTransactionDetail]([PayScheduleID]);');
EXEC(N'ALTER TABLE [dbo].[PaymentTransaction] ADD CONSTRAINT [PaymentTransaction_TransType_check] CHECK ([TransType] IN (''BOOKING'', ''FINE''));');
EXEC(N'ALTER TABLE [dbo].[PaymentTransaction] ADD CONSTRAINT [PaymentTransaction_TransStatus_check] CHECK ([TransStatus] IN (''PENDING'', ''PAID'', ''EXPIRED''));');
EXEC(N'ALTER TABLE [dbo].[PaymentTransactionDetail] ADD CONSTRAINT [PaymentTransactionDetail_PaymentTransNo_fkey] FOREIGN KEY ([PaymentTransNo]) REFERENCES [dbo].[PaymentTransaction]([PaymentTransNo]) ON DELETE NO ACTION ON UPDATE NO ACTION;');
EXEC(N'ALTER TABLE [dbo].[PaymentTransactionDetail] ADD CONSTRAINT [PaymentTransactionDetail_PayScheduleID_fkey] FOREIGN KEY ([PayScheduleID]) REFERENCES [dbo].[PaymentSchedule]([PayScheduleID]) ON DELETE NO ACTION ON UPDATE NO ACTION;');

DROP TABLE #OldPayment;
DROP TABLE #OldPaymentItem;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
