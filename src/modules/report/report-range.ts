import { HttpStatus } from '@nestjs/common';
import { ApiException } from '../../common/api-exception.js';

const MAX_RANGE_DAYS = 366;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
// รายงานแสดงรายการได้ไม่เกินเท่านี้ต่อครั้ง เกินแล้วให้ผู้ใช้ย่อช่วงเวลา
export const REPORT_ROW_LIMIT = 1000;

export function assertRange(
  fromIso: string,
  toIso: string,
): { from: Date; to: Date } {
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const rangeMs = to.getTime() - from.getTime();
  if (rangeMs < 0 || rangeMs > MAX_RANGE_DAYS * MS_PER_DAY) {
    throw new ApiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'REPORT_RANGE_INVALID',
      `Range must be between 0 and ${MAX_RANGE_DAYS} days`,
    );
  }
  return { from, to };
}
