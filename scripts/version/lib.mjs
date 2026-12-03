// Shared by change.mjs, release.mjs and check.mjs. No dependencies: these run before any `pnpm install`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PACKAGES = ['client', 'server'];
export const LEVELS = ['patch', 'minor', 'major'];
export const CHANGES_DIR = '.changes';

/** Source paths whose change needs an intent (docs, CI and tooling do not). */
export function needsIntent(files) {
  return files.some(
    (file) =>
      /^(client\/src|server\/src|server\/scripts|server\/supabase\/migrations)\//.test(file) ||
      /(^|\/)(package\.json|pnpm-workspace\.yaml)$/.test(file),
  );
}

export function isIntentFile(file) {
  return /^\.changes\/[^/]+\.md$/.test(file) && !file.endsWith('/README.md');
}

export function parseIntent(text, name = 'intent') {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error(`${name}: missing the --- front matter ---`);
  const levels = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [key, value] = line.split(':').map((part) => part.trim());
    if (!PACKAGES.includes(key)) throw new Error(`${name}: unknown package "${key}"`);
    if (!LEVELS.includes(value))
      throw new Error(`${name}: ${key} level must be one of ${LEVELS.join(', ')}`);
    levels[key] = value;
  }
  if (Object.keys(levels).length === 0) throw new Error(`${name}: no package level`);
  const summary = match[2].trim();
  if (!summary) throw new Error(`${name}: empty summary`);
  return { levels, summary };
}

export function formatIntent(levels, summary) {
  const lines = PACKAGES.filter((pkg) => levels[pkg]).map((pkg) => `${pkg}: ${levels[pkg]}`);
  return `---\n${lines.join('\n')}\n---\n\n${summary.trim()}\n`;
}

export function readIntents(root) {
  const dir = join(root, CHANGES_DIR);
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.md') && name !== 'README.md');
  } catch {
    return [];
  }
  return names.sort().map((name) => ({
    name,
    ...parseIntent(readFileSync(join(dir, name), 'utf8'), name),
  }));
}

/** The one line an intent becomes in a CHANGELOG (release.mjs writes it, releasedIntents looks for it). */
export const changelogLine = (summary) => `- ${summary.replace(/\s*\n\s*/g, ' ')}`;

/**
 * Intents whose line is already in their package's CHANGELOG: a release used them, but the release PR is squashed
 * into main, which never held them, so a back-merge into dev keeps them. Released again they would bump twice.
 */
export function releasedIntents(root, intents = readIntents(root)) {
  const logs = {};
  const lines = (pkg) => {
    if (!logs[pkg]) {
      let text = '';
      try {
        text = readFileSync(join(root, pkg, 'CHANGELOG.md'), 'utf8');
      } catch {
        // No CHANGELOG yet: nothing released.
      }
      logs[pkg] = new Set(text.split('\n'));
    }
    return logs[pkg];
  };
  return intents.filter((intent) =>
    Object.keys(intent.levels).some((pkg) => lines(pkg).has(changelogLine(intent.summary))),
  );
}

export const releasedProblem = (released) =>
  `.changes/ holds ${released.map((i) => i.name).join(', ')}, already in a CHANGELOG (a release used them and the back-merge kept them): delete them`;

export function highestLevel(levels) {
  return levels.reduce((best, level) =>
    LEVELS.indexOf(level) > LEVELS.indexOf(best) ? level : best,
  );
}

export function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Not a plain semver version: ${version}`);
  return match.slice(1).map(Number);
}

export function bump(version, level) {
  const [major, minor, patch] = parseVersion(version);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** `--flag value` and bare `--flag` pairs, plus positional arguments. */
export function parseArgs(argv, booleans = []) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // pnpm forwards `pnpm run change -- --client minor` with the `--` still in it (npm dropped it).
    if (arg === '--' && i === 0) continue;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (booleans.includes(key)) flags[key] = true;
    else if (argv[i + 1] === undefined) throw new Error(`${arg} needs a value`);
    else flags[key] = argv[(i += 1)];
  }
  return { flags, positional };
}

export function isMain(meta) {
  return meta.url === `file://${process.argv[1]}`;
}
