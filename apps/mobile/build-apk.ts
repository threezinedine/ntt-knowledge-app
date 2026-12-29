import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * `npm run mobile:apk`, after `sync` put the web app into the Android project:
 * builds the APK and copies it to dist/knowledge-manager.apk
 * (Gradle itself always calls it app-debug.apk). ANDROID_HOME and JAVA_HOME are
 * used when set, else looked for where Android Studio puts them.
 */
const android = join(import.meta.dirname, 'android');
const windows = process.platform === 'win32';
const home = homedir();

function find(variable: string, places: readonly string[]): string {
  const set = process.env[variable];
  if (set !== undefined && set !== '') return set;
  const found = places.find((place) => existsSync(place));
  if (found === undefined) {
    console.error(`${variable} is not set, and nothing was found in:\n  ${places.join('\n  ')}`);
    process.exit(1);
  }
  return found;
}

const env = {
  ...process.env,
  ANDROID_HOME: find('ANDROID_HOME', [
    join(home, 'Android', 'Sdk'),
    join(home, 'AppData', 'Local', 'Android', 'Sdk'),
    join(home, 'Library', 'Android', 'sdk'),
  ]),
  JAVA_HOME: find('JAVA_HOME', [
    '/opt/android-studio/jbr',
    join(home, 'android-studio', 'jbr'),
    'C:\\Program Files\\Android\\Android Studio\\jbr',
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
  ]),
};

// `sh gradlew`: the wrapper isn't executable in git.
const [command, args] = windows
  ? ['cmd.exe', ['/c', 'gradlew.bat', 'assembleDebug']]
  : ['sh', ['gradlew', 'assembleDebug']];
const { status } = spawnSync(command, args, { cwd: android, env, stdio: 'inherit' });
if (status !== 0) process.exit(status ?? 1);

const built = join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const out = join(import.meta.dirname, 'dist', 'knowledge-manager.apk');
mkdirSync(join(import.meta.dirname, 'dist'), { recursive: true });
copyFileSync(built, out);
process.stdout.write(`\n${out} (${(statSync(out).size / 1e6).toFixed(1)} MB)\n`);
