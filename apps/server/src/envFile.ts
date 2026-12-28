import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** The repo-root .env, for optional settings (KM_ALLOWED_HOSTS, ...). */
export const DEFAULT_ENV_FILE = new URL('../../../.env', import.meta.url);

/**
 * Loads KEY=value pairs from a .env file into `env`, never overriding a
 * variable that is already set (so the e2e config, Docker or the shell win).
 * Returns the path it loaded, or null when there is no such file.
 */
export function loadEnvFile(
  file: string | URL,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const path = file instanceof URL ? fileURLToPath(file) : file;
  if (!existsSync(path)) return null;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
    if (env[key] === undefined) env[key] = value;
  }
  return path;
}
