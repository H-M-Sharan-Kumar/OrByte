import { describe, expect, it } from 'vitest';
import { abstractFromIndex, citedNumbers } from './gemini.js';

describe('citedNumbers', () => {
  it('reads single and grouped markers', () => {
    expect(citedNumbers('A [1]. B [2, 3]. C [10].')).toEqual([1, 2, 3, 10]);
  });
  it('ignores text without markers', () => {
    expect(citedNumbers('No citations (2024).')).toEqual([]);
  });
});

describe('abstractFromIndex', () => {
  it('rebuilds word order from positions', () => {
    expect(abstractFromIndex({ graphs: [0, 3], are: [1], useful: [2] })).toBe('graphs are useful graphs');
  });
  it('returns null without an index', () => {
    expect(abstractFromIndex(null)).toBeNull();
  });
});
