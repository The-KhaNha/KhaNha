/** A paragraph, or a bulleted list of short points. */
export type LegalBlock = string | { list: string[] };

export interface LegalSection {
  heading: string;
  blocks: LegalBlock[];
}

/**
 * A legal document as typed data (P4 PR 01). It is a versioned text, so it lives in the repository and changes by pull
 * request, never as a site setting; `effectiveFrom` moves with every change to its words.
 */
export interface LegalDocument {
  title: string;
  /** The day this version took effect, `YYYY-MM-DD` (IST). */
  effectiveFrom: string;
  intro: string[];
  sections: LegalSection[];
}
