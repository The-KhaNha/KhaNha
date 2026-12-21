import { describe, expect, it } from 'vitest';
import type { StoreSettings } from '../../types/api';
import { changedAcceptance, toAcceptanceDraft, validateAcceptanceField } from './acceptanceRules';

describe('acceptance settings', () => {
  it('holds the server bounds: 60-900 seconds, 0-60 minutes, whole numbers', () => {
    const timeout = (v: string) => validateAcceptanceField('acceptanceTimeoutSeconds', v);
    expect(timeout('59')).toMatch(/between 60 and 900/);
    expect(timeout('60')).toBeNull();
    expect(timeout('900')).toBeNull();
    expect(timeout('901')).toMatch(/between 60 and 900/);
    expect(timeout('1.5')).toMatch(/whole number/);
    expect(validateAcceptanceField('slaBufferMinutes', '0')).toBeNull();
    expect(validateAcceptanceField('slaBufferMinutes', '61')).toMatch(/between 0 and 60/);
  });

  it('falls back to the defaults for an API without them and sends only what changed', () => {
    const saved = {} as StoreSettings;
    const draft = toAcceptanceDraft(saved);
    expect(draft).toEqual({
      acceptanceMode: 'AUTO',
      acceptanceTimeoutSeconds: '300',
      slaBufferMinutes: '10',
    });
    expect(changedAcceptance(saved, draft)).toEqual({});
    expect(
      changedAcceptance(saved, { ...draft, acceptanceMode: 'ALL', slaBufferMinutes: '15' }),
    ).toEqual({
      acceptanceMode: 'ALL',
      slaBufferMinutes: 15,
    });
  });
});
