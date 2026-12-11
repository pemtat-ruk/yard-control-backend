-- Role_Permission_Matrix ตามข้อมูลของ SA: แถวที่ไม่มี ActionID = สิทธิ์ทั้งเมนู (27 พ.ย. 2569)
-- จึงให้ ActionID ว่างได้ และเลิก unique (RoleID, ActionID) — กลุ่มเดียวมีหลายเมนูที่ ActionID ว่าง
BEGIN TRY

BEGIN TRAN;

-- DropIndex
ALTER TABLE [dbo].[Role_Permission_Matrix] DROP CONSTRAINT [Role_Permission_Matrix_RoleID_ActionID_key];

-- AlterTable
ALTER TABLE [dbo].[Role_Permission_Matrix] ALTER COLUMN [ActionID] BIGINT NULL;

-- CreateIndex
CREATE NONCLUSTERED INDEX [Role_Permission_Matrix_RoleID_idx] ON [dbo].[Role_Permission_Matrix]([RoleID]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

