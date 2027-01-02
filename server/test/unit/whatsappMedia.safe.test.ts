// A customer photo's state in the thread (P16 PR 06): a photo never waits for ever (a dead-lettered job finishes none).
import { describe, expect, it } from 'vitest';
import { mediaStatus } from '../../src/services/whatsappChat.service';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const row = (over: Record<string, unknown>) =>
  ({
    kind: 'image',
    media_status: 'PENDING',
    created_at: '2027-01-02T11:59:00Z',
    upload: null,
    ...over,
  }) as never;
const HOURS_AGO = '2027-01-02T10:00:00Z';

describe('mediaStatus', () => {
  it('is null for a message that is no picture', () => {
    expect(mediaStatus(row({ kind: 'text', media_status: null }), NOW)).toBeNull();
  });

  it('waits while a picture is fetched or re-encoded, and gives up after an hour', () => {
    expect(mediaStatus(row({}), NOW)).toBe('PENDING');
    expect(mediaStatus(row({ created_at: HOURS_AGO }), NOW)).toBe('FAILED');
    const stored = { media_status: 'STORED', upload: { status: 'UPLOADED' } };
    expect(mediaStatus(row(stored), NOW)).toBe('PENDING');
    expect(mediaStatus(row({ ...stored, created_at: HOURS_AGO }), NOW)).toBe('FAILED');
  });

  it('is ready once processed, however old, and failed when refused, gone or never had', () => {
    expect(
      mediaStatus(
        row({ media_status: 'STORED', upload: { status: 'PROCESSED' }, created_at: HOURS_AGO }),
        NOW,
      ),
    ).toBe('READY');
    expect(mediaStatus(row({ media_status: 'STORED', upload: { status: 'FAILED' } }), NOW)).toBe(
      'FAILED',
    );
    expect(mediaStatus(row({ media_status: 'STORED', upload: null }), NOW)).toBe('FAILED');
    expect(mediaStatus(row({ media_status: 'FAILED' }), NOW)).toBe('FAILED');
  });
});
