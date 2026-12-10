import { describe, it, expect } from 'vitest';
import { TAGS, MAX_TAG_LENGTH, MAX_TAGS } from '../constants/tags';

describe('TAGS', () => {
  it('trims and drops blank tags', () => {
    expect(TAGS.parse([' food ', '', '  ', 'work'])).toEqual(['food', 'work']);
  });

  it('refuses an over-long tag or too many tags', () => {
    expect(TAGS.safeParse(['x'.repeat(MAX_TAG_LENGTH)]).success).toBe(true);
    expect(TAGS.safeParse(['x'.repeat(MAX_TAG_LENGTH + 1)]).success).toBe(false);
    expect(TAGS.safeParse(Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`)).success).toBe(false);
  });
});
