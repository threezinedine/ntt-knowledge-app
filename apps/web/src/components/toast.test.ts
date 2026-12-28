import { describe, expect, it } from 'vitest';
import { toastDuration } from './toast';

describe('toastDuration', () => {
  it('keeps a short message for at least 4 seconds', () => {
    expect(toastDuration('Link copied')).toBe(4000);
    expect(toastDuration('')).toBe(4000);
  });

  it('keeps longer messages longer', () => {
    const short = toastDuration('x'.repeat(40));
    const long = toastDuration('x'.repeat(80));
    expect(long).toBeGreaterThan(short);
  });

  it('never keeps one longer than 10 seconds', () => {
    expect(toastDuration('x'.repeat(10_000))).toBe(10_000);
  });
});
