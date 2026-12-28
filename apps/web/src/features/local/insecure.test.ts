import { describe, expect, it } from 'vitest';
import { showInsecureCard } from './insecure';

describe('showInsecureCard', () => {
  it('stops a browser on an insecure address until the user continues', () => {
    expect(showInsecureCard({ isSecureContext: false, native: false, dismissed: false })).toBe(
      true,
    );
    expect(showInsecureCard({ isSecureContext: false, native: false, dismissed: true })).toBe(
      false,
    );
  });

  it('never stops a secure page or the phone app', () => {
    expect(showInsecureCard({ isSecureContext: true, native: false, dismissed: false })).toBe(
      false,
    );
    expect(showInsecureCard({ isSecureContext: false, native: true, dismissed: false })).toBe(
      false,
    );
  });
});
