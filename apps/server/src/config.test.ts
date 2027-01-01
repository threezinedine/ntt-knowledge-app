import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isWildcardHost, leftoverAuthSettings, loadConfig } from './config.js';
import { loadEnvFile } from './envFile.js';

describe('loadConfig', () => {
  it('still reads an old .env with the sign-in settings', () => {
    const config = loadConfig({ KM_AUTH: 'totp', KM_TOTP_SECRET: 'JBSWY3DP' });
    expect(config.KM_HOST).toBe('127.0.0.1');
    expect(leftoverAuthSettings({ KM_AUTH: 'off', KM_TOTP_SECRET: 'x' })).toEqual([
      'KM_AUTH',
      'KM_TOTP_SECRET',
    ]);
    expect(leftoverAuthSettings({})).toEqual([]);
  });

  it('splits KM_ALLOWED_HOSTS and checks KM_PUBLIC_URL', () => {
    expect(loadConfig({ KM_ALLOWED_HOSTS: ' km.lan, *.home.arpa ,' }).KM_ALLOWED_HOSTS).toEqual([
      'km.lan',
      '*.home.arpa',
    ]);
    expect(loadConfig({}).KM_PUBLIC_URL).toBeUndefined();
    expect(loadConfig({ KM_PUBLIC_URL: '' }).KM_PUBLIC_URL).toBeUndefined();
    expect(loadConfig({ KM_PUBLIC_URL: 'https://pc.tail1.ts.net' }).KM_PUBLIC_URL).toBe(
      'https://pc.tail1.ts.net',
    );
    expect(() => loadConfig({ KM_PUBLIC_URL: 'not a url' })).toThrow();
  });

  it('AI settings: an empty one (as compose.yaml passes it) means the default', () => {
    const empty = {
      KM_AI_API_KEY: '',
      KM_AI_BASE_URL: '',
      KM_AI_MODEL: ' ',
      KM_AI_REVIEW_HOUR: '',
      KM_AI_LANGUAGE: '',
    };
    for (const env of [{}, empty]) {
      expect(loadConfig(env)).toMatchObject({
        KM_AI_BASE_URL: 'https://api.deepseek.com',
        KM_AI_MODEL: 'deepseek-flash',
        KM_AI_REVIEW_HOUR: 6,
        KM_AI_LANGUAGE: 'Vietnamese',
      });
      expect(loadConfig(env).KM_AI_API_KEY).toBeUndefined();
    }
    expect(loadConfig({ KM_AI_REVIEW_HOUR: '0' }).KM_AI_REVIEW_HOUR).toBe(0);
    expect(() => loadConfig({ KM_AI_REVIEW_HOUR: '24' })).toThrow();
    // A broken key stops the start, without showing it.
    let message = '';
    try {
      loadConfig({ KM_AI_API_KEY: 'sk-sec\nret' });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('KM_AI_API_KEY must be one line');
    expect(message).not.toContain('sec');
  });

  it('knows wildcard bind addresses', () => {
    expect(isWildcardHost('0.0.0.0')).toBe(true);
    expect(isWildcardHost('::')).toBe(true);
    expect(isWildcardHost('127.0.0.1')).toBe(false);
    expect(isWildcardHost('100.101.102.103')).toBe(false);
  });
});

describe('loadEnvFile', () => {
  it('fills unset variables only, and tolerates a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'km-env-'));
    const file = join(dir, '.env');
    writeFileSync(file, '# comment\nA=from-file\nB="quoted value"\n');
    const env: NodeJS.ProcessEnv = { A: 'from-shell' };
    expect(loadEnvFile(file, env)).toBe(file);
    expect(env).toEqual({ A: 'from-shell', B: 'quoted value' });
    expect(loadEnvFile(join(dir, 'nope'), env)).toBeNull();
  });
});
