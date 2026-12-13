// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stringLiterals } from '../test/i18nScan';
import { SERVER_MESSAGES } from './serverMessages';

// Read from disk (Vitest runs in the client package): the server's own source is the only truth for its wording.
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(`${dir}/${entry.name}`)
      : entry.name.endsWith('.ts')
        ? [`${dir}/${entry.name}`]
        : [],
  );
// Whole literals of the server's own (non-test) source: a message must be one of them, not a part of a longer one.
const server = new Set(
  sourceFiles(`${process.cwd()}/../server/src`)
    .filter((file) => !/\.test\.ts$/.test(file))
    .flatMap((file) => [...stringLiterals(readFileSync(file, 'utf8'))]),
);

describe('the server messages the staff section translates', () => {
  it('lists each message once', () => {
    expect(new Set(SERVER_MESSAGES).size).toBe(SERVER_MESSAGES.length);
  });

  // A Hindi text for a sentence the server no longer says would be shown for nothing, or worse, for a changed meaning.
  it.each(SERVER_MESSAGES)('is still the server\'s own wording: "%s"', (message) => {
    expect(server.has(message), 'the server says this exactly, as one string').toBe(true);
  });
});
