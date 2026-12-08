// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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
const server = sourceFiles(`${process.cwd()}/../server/src`)
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

describe('the server messages the staff section translates', () => {
  it('lists each message once', () => {
    expect(new Set(SERVER_MESSAGES).size).toBe(SERVER_MESSAGES.length);
  });

  // A Hindi text for a sentence the server no longer says would be shown for nothing, or worse, for a changed meaning.
  it.each(SERVER_MESSAGES)('is still the server\'s own wording: "%s"', (message) => {
    expect(server).toContain(message);
  });
});
