import { importFileType } from './import-file-type.js';

describe('importFileType', () => {
  it('follows the file the user picked', () => {
    expect(importFileType('จองเดือน ธ.ค..XLSX ')).toContain('spreadsheetml');
    expect(importFileType('bookings.csv')).toBe('text/csv');
  });

  it('is CSV when the name is missing', () => {
    expect(importFileType(undefined)).toBe('text/csv');
  });
});
