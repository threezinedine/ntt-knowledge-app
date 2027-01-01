import { newId } from '@km/core';
import { createSettingsRepository } from '@km/engine';
import { createOpenAiCompatible } from './ai/openAiCompatible.js';
import { createAiReviewer } from './ai/reviewer.js';
import { buildApp } from './app.js';
import { isWildcardHost, leftoverAuthSettings, levelConfigPath, loadConfig } from './config.js';
import { hasUnversionedGraph, seedFirstVersion } from './seed.js';
import { openDatabase } from './db/database.js';
import { loadLevelConfig } from './levelConfig.js';
import { sha256 } from './hash.js';
import { DEFAULT_ENV_FILE, loadEnvFile } from './envFile.js';
import { createAiReviewRepository } from './repositories/aiReviewRepository.js';
import { createHubRepository } from './repositories/hubRepository.js';
import { watchParent } from './watchParent.js';

// Optional settings live in the repo-root .env (gitignored); real env vars win over it.
const envFile = loadEnvFile(process.env.KM_ENV_FILE ?? DEFAULT_ENV_FILE);
const config = loadConfig(process.env);
const levelPath = levelConfigPath(config);
const level = loadLevelConfig(levelPath); // throws (stops startup) if the file is broken
const db = openDatabase(config.KM_DB_PATH);
// `npm run dev` shares .env with the real hub, and restarts at every save: it
// must not review (and pay) a second time.
const aiKey = process.argv.includes('--no-ai') ? undefined : config.KM_AI_API_KEY;
const app = await buildApp({
  db,
  staticDir: config.KM_STATIC_DIR,
  // A concrete bind address (not a wildcard) is always a legitimate Host.
  allowedHosts: [
    ...config.KM_ALLOWED_HOSTS,
    ...(isWildcardHost(config.KM_HOST) ? [] : [config.KM_HOST]),
  ],
  logger: { level: config.KM_LOG_LEVEL },
  levelConfig: level.config,
  publicUrl: config.KM_PUBLIC_URL,
  hub: { keepVersions: config.KM_HUB_KEEP_VERSIONS },
  ai:
    aiKey === undefined
      ? undefined
      : {
          hour: config.KM_AI_REVIEW_HOUR,
          // Made below (it logs through the app), before the app listens.
          ask: (nodeId) => reviewer?.ask(nodeId) ?? Promise.reject(new Error('No AI reviewer')),
        },
});
const ctx = { db, now: Date.now, newId };
const reviewer: ReturnType<typeof createAiReviewer> | null =
  aiKey === undefined
    ? null
    : createAiReviewer({
        db,
        hub: createHubRepository(ctx),
        reviews: createAiReviewRepository(ctx),
        settings: createSettingsRepository(ctx),
        // Another kind of AI service: another AiProvider here (ai/provider.ts).
        provider: createOpenAiCompatible({
          baseUrl: config.KM_AI_BASE_URL,
          apiKey: aiKey,
          model: config.KM_AI_MODEL,
        }),
        service: sha256(JSON.stringify([config.KM_AI_BASE_URL, config.KM_AI_MODEL, aiKey])),
        levelConfig: level.config,
        hour: config.KM_AI_REVIEW_HOUR,
        language: config.KM_AI_LANGUAGE,
        log: app.log,
      });
if (envFile) app.log.info({ path: envFile }, 'Loaded .env');
const leftovers = leftoverAuthSettings(process.env);
if (leftovers.length > 0) {
  app.log.warn(
    { settings: leftovers },
    'These settings are no longer used (no sign-in any more); access is protected by your ' +
      'Tailscale network. You can delete them.',
  );
}
// Docker publishes the port itself (on 127.0.0.1 by default, see compose.yaml).
if (isWildcardHost(config.KM_HOST) && process.env.KM_IN_DOCKER !== '1') {
  app.log.warn(
    { host: config.KM_HOST },
    'The hub has no sign-in and listens on every network: anyone who can reach this machine ' +
      'can read and overwrite it. Keep KM_HOST=127.0.0.1 and use `tailscale serve` (INSTALL.md).',
  );
}
app.log.info({ path: levelPath, source: level.source }, 'Level config loaded');
const seeded = seedFirstVersion(db);
if (seeded) {
  app.log.info({ version: seeded.version }, "This server's graph became the first version");
} else if (hasUnversionedGraph(db)) {
  app.log.warn(
    "This server's own graph tables hold data that is in no hub version (edited here before " +
      'the hub took over). Devices cannot pull it; it is left untouched in the database.',
  );
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Shutting down');
  await reviewer?.stop();
  await app.close();
  db.close();
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
if (config.KM_PARENT_PID !== undefined) {
  watchParent(config.KM_PARENT_PID, () => void shutdown('parent exited'));
}

await app.listen({ host: config.KM_HOST, port: config.KM_PORT });
app.log.info({ db: config.KM_DB_PATH }, 'Knowledge Manager ready');
if (reviewer) {
  reviewer.start();
  app.log.info(
    { model: config.KM_AI_MODEL, at: config.KM_AI_BASE_URL, hour: config.KM_AI_REVIEW_HOUR },
    'AI reviews are on: a few notes a day are sent to this service',
  );
}
