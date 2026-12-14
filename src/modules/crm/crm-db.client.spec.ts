import { describe, expect, it } from 'vitest';
import { isUsable } from './crm-db.client.js';

describe('isUsable', () => {
  it('buyers must have registered through the market LINE OA', () => {
    expect(isUsable('1', false)).toBe(true);
    expect(isUsable('0', false)).toBe(false);
    expect(isUsable(null, false)).toBe(false);
    expect(isUsable('', false)).toBe(false);
  });

  it('labourers do not need LINE, only a row marked unregistered (0) is refused', () => {
    expect(isUsable(null, true)).toBe(true);
    expect(isUsable('', true)).toBe(true);
    expect(isUsable('1', true)).toBe(true);
    expect(isUsable(' 0 ', true)).toBe(false);
  });
});
