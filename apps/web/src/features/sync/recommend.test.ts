import type { SyncState } from '@km/core';
import { describe, expect, it } from 'vitest';
import { recommendAction } from './recommend';

describe('recommendAction', () => {
  it('puts Push forward when this device has changes', () => {
    expect(recommendAction('changes', false)).toBe('push');
  });

  it('puts Pull forward when the hub is ahead', () => {
    expect(recommendAction('behind', false)).toBe('pull');
    expect(recommendAction('behind', true)).toBe('pull');
  });

  it('says up to date when there is nothing to do', () => {
    expect(recommendAction('upToDate', false)).toBe('upToDate');
    expect(recommendAction('upToDate', true)).toBe('upToDate');
  });

  it('explains a diverged state instead of picking a side', () => {
    expect(recommendAction('diverged', false)).toBe('diverged');
  });

  it('puts nothing forward when there is no hub to talk to', () => {
    for (const state of ['off', 'offline', 'error'] as const) {
      expect(recommendAction(state, false)).toBeNull();
      expect(recommendAction(state, true)).toBeNull();
    }
  });

  it('on the phone only ever puts Pull forward', () => {
    const states: SyncState[] = [
      'off',
      'offline',
      'error',
      'upToDate',
      'changes',
      'behind',
      'diverged',
    ];
    for (const state of states) {
      const rec = recommendAction(state, true);
      expect(rec === null || rec === 'pull' || rec === 'upToDate').toBe(true);
    }
  });
});
