import { describe, expect, it } from 'vitest';
import { normalisePhone, PhoneInput } from './phone.js';

describe('normalisePhone', () => {
  it.each([
    ['98480 12345', '+919848012345'],
    ['09848012345', '+919848012345'],
    ['919848012345', '+919848012345'],
    ['+91 98480-12345', '+919848012345'],
    ['(98480) 123.45', '+919848012345'],
    ['+919848012345', '+919848012345'],
    ['6000000000', '+916000000000'],
    ['+14155550123', '+14155550123'],
    ['+44 20 7946 0958', '+442079460958'],
  ])('%s becomes %s', (raw, expected) => {
    expect(normalisePhone(raw)).toBe(expected);
  });

  it.each(['12345', '5848012345', '9848012', '+0123456789', '98480123456789012', 'phone', ''])('%s is rejected', (raw) => {
    expect(normalisePhone(raw)).toBeNull();
  });

  it('PhoneInput fails with VALIDATION issues and never echoes the value', () => {
    const result = PhoneInput.safeParse('12345');
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).not.toContain('12345');
  });
});
