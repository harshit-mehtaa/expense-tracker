import { describe, expect, it } from 'vitest';
import { formatTagInput, parseTagInput } from '@/lib/tags';

describe('parseTagInput', () => {
  it('splits on commas, trims, and drops blank entries', () => {
    expect(parseTagInput(' food, , work ,')).toEqual(['food', 'work']);
  });

  it('treats an empty or missing field as no tags', () => {
    expect(parseTagInput('')).toEqual([]);
    expect(parseTagInput(undefined)).toEqual([]);
    expect(parseTagInput(null)).toEqual([]);
  });
});

describe('formatTagInput', () => {
  it('joins tags for the input, and round-trips through parseTagInput', () => {
    expect(formatTagInput(['food', 'work'])).toBe('food, work');
    expect(parseTagInput(formatTagInput(['food', 'work']))).toEqual(['food', 'work']);
    expect(formatTagInput(undefined)).toBe('');
  });
});
