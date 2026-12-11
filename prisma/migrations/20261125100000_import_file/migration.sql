-- ImportFile ตาม DDL ของ SA (25 พ.ย. 2569) + ย้ายประวัติการนำเข้าเดิม (AuditLog BOOKING_IMPORT) มาเป็นแถวของตารางนี้
-- เลขที่ไฟล์ I{ปี}-{เดือน}-{เลขรัน 4 หลัก} ตามเดือนของเวลานำเข้า (เวลาไทย) และตั้ง DocumentRunnings ให้รันต่อได้
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[ImportFile] (
    [ID] BIGINT NOT NULL IDENTITY(1,1),
    [ImportFileNo] VARCHAR(13),
    [FileName] NVARCHAR(500),
    [FileType] NVARCHAR(100),
    [FileSize] BIGINT,
    [TotalRecord] INT,
    [FilePath] NVARCHAR(500),
    [CreatedBy] NVARCHAR(30),
    [CreatedDate] DATETIME CONSTRAINT [ImportFile_CreatedDate_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ImportFile_pkey] PRIMARY KEY CLUSTERED ([ID])
);

CREATE NONCLUSTERED INDEX [ImportFile_ImportFileNo_idx] ON [dbo].[ImportFile]([ImportFileNo]);

EXEC('
WITH imports AS (
  SELECT a.[ID], a.[UserID], a.[CreatedDate], a.[NewValue],
    FORMAT(DATEADD(HOUR, 7, a.[CreatedDate]), ''yyyy'') AS [Y],
    FORMAT(DATEADD(HOUR, 7, a.[CreatedDate]), ''MM'') AS [M],
    ROW_NUMBER() OVER (
      PARTITION BY FORMAT(DATEADD(HOUR, 7, a.[CreatedDate]), ''yyyy-MM'')
      ORDER BY a.[ID]) AS [N]
  FROM [dbo].[AuditLog] a
  WHERE a.[ActionType] = ''BOOKING_IMPORT''
)
SELECT [ID], [UserID], [CreatedDate], [NewValue], [Y], [M], [N],
  ''I'' + [Y] + ''-'' + [M] + ''-'' + RIGHT(''0000'' + CAST([N] AS VARCHAR(4)), 4) AS [No]
INTO #imports
FROM imports;

INSERT INTO [dbo].[ImportFile] ([ImportFileNo], [FileName], [FileType], [FileSize], [TotalRecord], [FilePath], [CreatedBy], [CreatedDate])
SELECT i.[No],
  JSON_VALUE(i.[NewValue], ''$.fileName''),
  N''text/csv'',
  NULL,
  ISNULL(TRY_CAST(JSON_VALUE(i.[NewValue], ''$.count'') AS INT), 0),
  NULL,
  i.[UserID],
  i.[CreatedDate]
FROM #imports i
ORDER BY i.[ID];

UPDATE a SET [TransID] = i.[No]
FROM [dbo].[AuditLog] a JOIN #imports i ON i.[ID] = a.[ID];

INSERT INTO [dbo].[DocumentRunnings] ([Prefix], [Year], [Month], [LastNumber], [CreatedBy], [CreatedDate])
SELECT ''I'', [Y], [M], MAX([N]), N''system'', CURRENT_TIMESTAMP
FROM #imports
GROUP BY [Y], [M];

DROP TABLE #imports;
');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
