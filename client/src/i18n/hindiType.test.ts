// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Read from disk (Vitest runs in the client package): under this config a `?raw` CSS import comes back empty.
const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8');

/**
 * Devanagari has no capitals, and letter-spacing pulls its joined letters apart (the history heading "इतिहास" read
 * "इतिहा स" under the eyebrow style). One rule keeps every Hindi text tight, so no component has to know.
 */
describe('Hindi type', () => {
  const rule =
    /:lang\(hi\)\s*\*:not\(input,\s*textarea\)\s*\{[^}]*letter-spacing:\s*normal;[^}]*\}/;

  it('resets letter-spacing for everything under lang="hi" except the typed fields', () => {
    expect(css).toMatch(rule);
  });

  // Inside @layer or @utility the tracking utilities would outrank it; outside, any layer loses to it.
  it('is unlayered, so it outranks the tracking utilities', () => {
    const at = css.search(rule);
    expect(at).toBeGreaterThanOrEqual(0);
    const before = css.slice(0, at).replace(/\/\*[\s\S]*?\*\//g, '');
    const depth = (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;
    expect(depth).toBe(0);
  });
});
