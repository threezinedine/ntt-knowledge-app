import { describe, expect, it } from 'vitest';
import { crossOriginHub } from './hubAddress';

describe('crossOriginHub', () => {
  it('lets a browser reach the hub that served the page', () => {
    expect(crossOriginHub('http://localhost:4317', 'http://localhost:4317', false)).toBeNull();
    expect(
      crossOriginHub('https://pc.tail1.ts.net', ' https://pc.tail1.ts.net/ ', false),
    ).toBeNull();
  });

  it('says an https page blocks an http:// hub', () => {
    expect(crossOriginHub('https://pc.tail1.ts.net', 'http://100.1.2.3:4317', false)).toBe('mixed');
  });

  it('says another origin needs its own page', () => {
    expect(crossOriginHub('http://localhost:4317', 'https://pc.tail1.ts.net', false)).toBe('cross');
    expect(crossOriginHub('http://localhost:4317', 'http://100.1.2.3:4317', false)).toBe('cross');
    expect(crossOriginHub('https://pc.tail1.ts.net', 'https://other.tail1.ts.net', false)).toBe(
      'cross',
    );
  });

  it('stays quiet for the phone app and half-typed addresses', () => {
    expect(crossOriginHub('https://localhost', 'http://100.1.2.3:4317', true)).toBeNull();
    expect(crossOriginHub('http://localhost:4317', 'pc.tail1', false)).toBeNull();
    expect(crossOriginHub('http://localhost:4317', '', false)).toBeNull();
  });
});
