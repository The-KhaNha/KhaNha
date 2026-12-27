// Every `journey-*` test id the staging journeys (client/e2e-journeys) look for must still be written in client/src:
// they run at night against staging, so without this a refactor that drops a hook is found then, not on its PR.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Quoted or inside a `[data-testid="…"]` selector; a mention in prose is not a hook.
const ID = /['"](journey-[a-z]+(?:-[a-z]+)*)['"]/g;

// Strings first, so a `//` or `/*` inside one is not taken for a comment; `://` is a URL in JSX text.
const STRING_OR_COMMENT =
  /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g;

function idsIn(dir) {
  const ids = new Set();
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    const code = readFileSync(join(dir, file), 'utf8').replace(STRING_OR_COMMENT, '$1');
    for (const [, id] of code.matchAll(ID)) ids.add(id);
  }
  return ids;
}

export function missingTestIds(root) {
  const used = idsIn(join(root, 'client/e2e-journeys'));
  const written = idsIn(join(root, 'client/src'));
  return { used: [...used].sort(), missing: [...used].filter((id) => !written.has(id)).sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { used, missing } = missingTestIds(fileURLToPath(new URL('../..', import.meta.url)));
  if (used.length === 0 || missing.length > 0) {
    console.error(
      used.length === 0
        ? 'No journey-* test id found in client/e2e-journeys: this check would check nothing.'
        : `The staging journeys use test ids that client/src no longer has: ${missing.join(', ')}`,
    );
    process.exit(1);
  }
  console.log(`All ${used.length} journey test ids are in client/src.`);
}
