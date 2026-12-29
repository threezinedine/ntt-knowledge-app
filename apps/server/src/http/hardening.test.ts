import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SNAPSHOT_FORMAT, type ApiErrorBody } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';
import { createHostMatcher, hostnameOf } from './hostGuard.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp({ allowedHosts: ['km.lan', '*.home.arpa'] });
});
afterEach(async () => {
  await t.close();
});

const health = (headers: Record<string, string>) => t.app.inject({ url: '/api/health', headers });

describe('host guard (DNS rebinding)', () => {
  it('allows loopback, IP addresses, Tailscale names, this machine and KM_ALLOWED_HOSTS', async () => {
    for (const host of [
      'localhost:4317',
      '127.0.0.1:4317',
      '[::1]:4317',
      'km-pc.tail1234.ts.net',
      'KM-PC.tail1234.ts.net.',
      '100.101.102.103:4317',
      '[fd7a:115c:a1e0::1]',
      '[fd7a:115c:a1e0::1]:4317',
      'km-hub:4317',
      'km.lan',
      'nas.home.arpa:4317',
    ]) {
      const ok = await health({ host });
      expect(ok.statusCode, host).toBe(200);
    }
  });

  it('rejects other hostnames, naming KM_ALLOWED_HOSTS', async () => {
    for (const host of [
      'evil.example:4317',
      'ts.net.evil.example',
      'evilts.net',
      'home.arpa',
      'km-hub.evil.example',
      '999.1.1.1',
    ]) {
      const res = await health({ host });
      expect(res.statusCode, host).toBe(403);
      const error = res.json<ApiErrorBody>().error;
      expect(error.code).toBe('FORBIDDEN_HOST');
      expect(error.message).toContain('KM_ALLOWED_HOSTS');
    }
  });

  it('refuses anything that came through Tailscale Funnel', async () => {
    const res = await health({ host: 'km-pc.tail1234.ts.net', 'tailscale-funnel-request': '?1' });
    expect(res.statusCode).toBe(403);
    const error = res.json<ApiErrorBody>().error;
    expect(error.message).toContain('tailscale serve');
    expect(error.reason).toBe('HUB_FUNNEL');
  });

  it('parses hostnames including IPv6 literals', () => {
    expect(hostnameOf('Example.COM:80')).toBe('example.com');
    expect(hostnameOf('[::1]:4317')).toBe('[::1]');
    expect(hostnameOf('127.0.0.1')).toBe('127.0.0.1');
    expect(hostnameOf('pc.tail1.ts.net.')).toBe('pc.tail1.ts.net');
  });

  it('matches the machine’s short name too', () => {
    const allowed = createHostMatcher([], 'Desk.local');
    expect(allowed('desk')).toBe(true);
    expect(allowed('desk.local')).toBe(true);
    expect(allowed('other')).toBe(false);
  });
});

describe('cross-site writes', () => {
  const push = (headers: Record<string, string>, payload: string) =>
    t.app.inject({ method: 'POST', url: '/api/hub/versions', headers, payload });
  const body = JSON.stringify({
    baseVersion: null,
    snapshot: {
      format: SNAPSHOT_FORMAT,
      tables: {
        nodes: [],
        node_layouts: [],
        edges: [],
        tags: [],
        node_tags: [],
        why_sessions: [],
      },
    },
  });

  it('a hub write that isn’t JSON is refused', async () => {
    const res = await push({ 'content-type': 'text/plain' }, body);
    expect(res.statusCode).toBe(415);
    expect(res.json<ApiErrorBody>().error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    const none = await t.app.inject({ method: 'POST', url: '/api/hub/versions' });
    expect(none.statusCode).toBe(415);
  });

  it('a write from a foreign page is refused', async () => {
    for (const origin of ['https://evil.com', 'null']) {
      const res = await push({ 'content-type': 'application/json', origin }, body);
      expect(res.statusCode, origin).toBe(403);
    }
  });

  it('a write from another page the host guard would let in is refused too', async () => {
    // Someone else's Funnel site, or a page served from a bare IP address.
    for (const origin of ['https://evil.tail999.ts.net', 'http://203.0.113.5']) {
      const res = await push(
        { 'content-type': 'application/json', origin, host: 'km-pc.tail1234.ts.net' },
        body,
      );
      expect(res.statusCode, origin).toBe(403);
    }
  });

  it('with a loopback Host, a Tailscale page other than this machine’s is refused', async () => {
    // Someone else's Funnel site, or another machine's page in the tailnet.
    for (const origin of ['https://evil.tail999.ts.net', 'https://km-pc.tail1234.ts.net']) {
      const res = await push(
        { 'content-type': 'application/json', origin, host: '127.0.0.1:4317' },
        body,
      );
      expect(res.statusCode, origin).toBe(403);
    }
  });

  it('a write through a proxy that set Host to loopback is taken from this machine’s page', async () => {
    // The test hub's machine name is km-hub.
    const res = await push(
      {
        'content-type': 'application/json',
        origin: 'https://km-hub.tail1234.ts.net',
        host: '127.0.0.1:4317',
      },
      body,
    );
    expect(res.statusCode).toBe(201);
    const dev = await push(
      {
        'content-type': 'application/json',
        origin: 'http://localhost:5173',
        host: 'localhost:4317',
      },
      body,
    );
    // The dev server's page: past the Origin check; the same data again is
    // simply the newest version (an idempotent push), not a new one.
    expect(dev.statusCode).toBe(200);
  });

  it('with a loopback Host, a write from KM_PUBLIC_URL’s page is taken', async () => {
    const other = await createTestApp({ publicUrl: 'https://notes.tail1234.ts.net' });
    try {
      const res = await other.app.inject({
        method: 'POST',
        url: '/api/hub/versions',
        headers: {
          'content-type': 'application/json',
          origin: 'https://notes.tail1234.ts.net',
          host: 'localhost:4317',
        },
        payload: body,
      });
      expect(res.statusCode).toBe(201);
    } finally {
      await other.close();
    }
  });

  it('a JSON write from the hub’s own page is taken', async () => {
    const res = await push(
      {
        'content-type': 'application/json; charset=utf-8',
        origin: 'https://km-pc.tail1234.ts.net',
        host: 'km-pc.tail1234.ts.net',
      },
      body,
    );
    expect(res.statusCode).toBe(201);
  });
});

describe('error codes', () => {
  it('a route that isn’t there is a JSON 404', async () => {
    const res = await t.request<ApiErrorBody>('GET', '/api/nodes');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('the web app’s files', () => {
  it('serves files built after the start; missing ones are a JSON 404', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'km-static-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<p>app</p>');
    const web = await createTestApp({ staticDir: dir });
    try {
      writeFileSync(join(dir, 'assets', 'new.js'), 'let a;'); // a rebuild
      const file = await web.app.inject('/assets/new.js?v=1');
      expect(file.statusCode).toBe(200);
      expect(file.headers['content-type']).toContain('javascript');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      const gone = await web.app.inject('/assets/gone.js');
      expect(gone.statusCode).toBe(404);
      expect(gone.json<ApiErrorBody>().error.code).toBe('NOT_FOUND');
      expect((await web.app.inject('/nodes/abc')).body).toBe('<p>app</p>');
      expect((await web.app.inject('/..%2f..%2fetc/passwd.txt')).statusCode).not.toBe(200);
    } finally {
      await web.close();
      rmSync(dir, { recursive: true });
    }
  });
});
