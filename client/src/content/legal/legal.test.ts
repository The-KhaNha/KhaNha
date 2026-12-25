import { describe, expect, it } from 'vitest';
import { formatEffectiveDate, LEGAL_DOCUMENTS } from '.';
import type { LegalDocument } from './types';

// The text is published as it stands, so a placeholder left in it would go live (P4 PR 01).
const PLACEHOLDER = /\bTODO\b|\bTBD\b|\bFIXME\b|\bXXX\b|lorem|ipsum|<[^>]*>|\[[^\]]*\]|\{\{|…\s*$/i;

function texts(doc: LegalDocument): string[] {
  return [
    doc.title,
    ...doc.intro,
    ...doc.sections.flatMap((s) => [
      s.heading,
      ...s.blocks.flatMap((b) => (typeof b === 'string' ? [b] : b.list)),
    ]),
  ];
}

describe.each(Object.entries(LEGAL_DOCUMENTS))('the %s document', (_name, doc) => {
  it('holds no placeholder text', () => {
    for (const text of texts(doc)) expect(text, text).not.toMatch(PLACEHOLDER);
  });

  it('has no empty section, paragraph or list', () => {
    expect(doc.intro.length).toBeGreaterThan(0);
    expect(doc.sections.length).toBeGreaterThan(0);
    for (const s of doc.sections) {
      expect(s.blocks.length, s.heading).toBeGreaterThan(0);
      for (const b of s.blocks) {
        if (typeof b === 'string') expect(b.trim(), s.heading).not.toBe('');
        else expect(b.list.length, s.heading).toBeGreaterThan(0);
      }
    }
    for (const text of texts(doc)) expect(text.trim()).not.toBe('');
  });

  it('has unique section headings (they are the React keys and the reader’s map)', () => {
    const headings = doc.sections.map((s) => s.heading);
    expect(new Set(headings).size).toBe(headings.length);
  });

  it('has a real effective date', () => {
    expect(doc.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatEffectiveDate(doc.effectiveFrom)).not.toMatch(/invalid/i);
  });
});

describe('formatEffectiveDate', () => {
  it('reads the day in IST whatever the device zone', () => {
    expect(formatEffectiveDate('2026-12-21')).toBe('21 December 2026');
    expect(formatEffectiveDate('2027-01-01')).toBe('1 January 2027');
  });
});

// Each data flow the app has, and the words in the policy that disclose it: a flow added to the code without its line
// here and in the policy is the gap a review keeps finding (#315).
const DISCLOSURES: [flow: string, phrase: RegExp, doc: keyof typeof LEGAL_DOCUMENTS][] = [
  [
    'Google sign-in reads name, email and email_verified',
    /sign in with Google.*name.*email address.*confirmed/s,
    'privacy',
  ],
  ['Google is a recipient of the sign-in', /Continue with Google/, 'privacy'],
  ['whatsapp_chats stays with the café’s store', /record of your chat with each café/, 'privacy'],
  ['the sign-in provider’s sessions end with the account', /ends your sessions/, 'privacy'],
  ['submit_review stores stars for the café', /Your ratings.*stars/, 'privacy'],
  [
    'submit_review stores a thumb per dish',
    /Your ratings.*thumbs up or down for each dish/,
    'privacy',
  ],
  ['submit_review stores tags', /Your ratings.*tags/, 'privacy'],
  ['submit_review stores a comment', /Your ratings.*comment/, 'privacy'],
  [
    'delete_own_account clears a rating’s comment and tags',
    /delete your account, your comments and tags are removed/,
    'privacy',
  ],
  [
    'delete_own_account refuses ADMIN and BRAND_OWNER',
    /café owner’s or administrator’s account cannot be deleted/,
    'privacy',
  ],
  [
    'delete_own_account refuses ADMIN and BRAND_OWNER',
    /café owner or administrator writes to us/,
    'terms',
  ],
];

describe('the disclosures', () => {
  it.each(DISCLOSURES)('%s', (_flow, phrase, name) => {
    expect(texts(LEGAL_DOCUMENTS[name]).join('\n')).toMatch(phrase);
  });
});
