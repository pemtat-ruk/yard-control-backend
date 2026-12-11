const CSV = 'text/csv';
const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ImportFile.FileType: ชนิดของไฟล์ที่ผู้ใช้เลือก (เนื้อหาที่ส่งมาเป็น CSV เสมอ)
export function importFileType(fileName: string | undefined): string {
  return fileName?.trim().toLowerCase().endsWith('.xlsx') ? XLSX : CSV;
}
