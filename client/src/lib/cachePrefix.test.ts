import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CACHE_PREFIX } from './useResource';

// The response types useResource persists (config, the stores list, a store, a menu) and the types inside them.
const PERSISTED = [
  'OpenStateName',
  'Store',
  'StoreRating',
  'PolicyStage',
  'PolicyRule',
  'CancellationPolicy',
  'StoreSummary',
  'MenuItem',
  'Diet',
  'MenuCategory',
  'MenuResponse',
  'BannerSlideKind',
  'BannerSlide',
  'StoreListResponse',
  'ModifierGroup',
  'Config',
];

/** Each persisted declaration's text in types/api.ts, from `export … Name` to the end of its block or line. */
function persistedShapes(): string {
  const source = readFileSync(join(__dirname, '../types/api.ts'), 'utf8');
  return PERSISTED.map((name) => {
    const match = new RegExp(
      `^export (?:interface|type) ${name}\\b[\\s\\S]*?^(?:}|[^\\s].*;)$`,
      'm',
    ).exec(source);
    if (!match) throw new Error(`types/api.ts no longer declares ${name}`);
    // Comments do not change a shape.
    return match[0].replace(/\/\*\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/\s+/g, ' ');
  }).join('\n');
}

// A persisted shape changed with the same prefix: an old phone renders the old copy with new code (a field it now
// reads is missing). Bump CACHE_PREFIX in useResource.ts, then update both values here.
const PIN = { prefix: 'khanha_cache:v14:', shapes: 'a6a8221306bb3b4d' };

describe('CACHE_PREFIX', () => {
  it('is bumped whenever a persisted response shape changes', () => {
    const hash = createHash('sha256').update(persistedShapes()).digest('hex').slice(0, 16);
    expect({ prefix: CACHE_PREFIX, shapes: hash }).toEqual(PIN);
  });
});
