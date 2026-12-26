import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FLAG_RULES, ruleRefusal, supportedRules } from '../../src/domain/flagRules';
import { setFlag } from '../../src/services/flags.service';
import { supabaseAdmin } from '../../src/utils/supabase';

describe('supportedRules and ruleRefusal', () => {
  it('allows what the flag is read with, and always allows clearing', () => {
    expect(ruleRefusal('reviews', { storeIds: ['a'], roles: ['ADMIN'], percent: 5 })).toBeNull();
    expect(ruleRefusal('pickup_qr', { storeIds: ['a'] })).toBeNull();
    for (const key of [...Object.keys(FLAG_RULES), 'not_listed'])
      expect(ruleRefusal(key, {}), key).toBeNull();
  });

  it('refuses the rest in words', () => {
    expect(ruleRefusal('pickup_qr', { percent: 0 })).toBe(
      "pickup_qr is checked per café, not per person, so it can't be limited by account type or percentage.",
    );
    expect(ruleRefusal('pickup_qr', { storeIds: ['a'], roles: ['ADMIN'] })).not.toBeNull();
    expect(ruleRefusal('usuals', { storeIds: ['a'] })).toBe(
      "usuals is checked for everyone at once, so it can't be limited by café, account type or percentage.",
    );
  });

  it('supports nothing for a key that is not listed', () => {
    expect(supportedRules('not_listed')).toEqual([]);
    expect(supportedRules('toString')).toEqual([]);
  });
});

describe('setFlag', () => {
  it('is a 400 before anything is written when a rule cannot be honoured', async () => {
    const from = vi.spyOn(supabaseAdmin, 'from');
    await expect(
      setFlag(
        'pickup_qr',
        { rules: { percent: 10 } },
        { actor: { type: 'USER', id: 'a', role: 'ADMIN' }, requestId: 'r' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(from).not.toHaveBeenCalled();
  });
});

// `isEnabled`'s type holds the server's own calls to the registry. The client's reads of /api/config's `features` are
// evaluated for nobody (no café, no account), which TypeScript cannot see, so they are read from its source.
describe('flags the client reads from /api/config', () => {
  const src = join(__dirname, '../../../client/src');
  const read = new Set<string>();
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue;
    const code = readFileSync(join(src, file), 'utf8');
    for (const match of code.matchAll(/(?:config|useConfig\(\))\.features\.(\w+)/g))
      read.add(match[1]!);
  }

  it('support no rules', () => {
    expect(read).toContain('google_sign_in');
    for (const key of read) expect(supportedRules(key), key).toEqual([]);
  });
});
