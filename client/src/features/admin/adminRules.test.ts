import { describe, expect, it } from 'vitest';
import { ADMIN_GROUPS, ADMIN_SECTIONS } from './adminRules';

describe('ADMIN_SECTIONS', () => {
  it('puts every section in a known group, under a path of its own', () => {
    const groups = new Set(ADMIN_GROUPS.map((group) => group.id));
    for (const section of ADMIN_SECTIONS)
      expect(groups.has(section.group), section.path).toBe(true);
    const paths = ADMIN_SECTIONS.map((section) => section.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
