import { describe, expect, it } from 'vitest';
import { draftToPatch } from './nodeDraft';

describe('draftToPatch', () => {
  it('sends every field when all are valid (trimmed by schema)', () => {
    expect(draftToPatch({ title: ' T ', shortTitle: ' s ', content: 'c' })).toEqual({
      title: 'T',
      shortTitle: 's',
      content: 'c',
    });
  });

  it('still saves content when the title is blank', () => {
    expect(draftToPatch({ title: '   ', shortTitle: ' ', content: 'keep me' })).toEqual({
      content: 'keep me',
      shortTitle: null, // blank: no short name
    });
  });
});
