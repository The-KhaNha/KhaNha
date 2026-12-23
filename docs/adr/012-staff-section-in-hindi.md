# ADR-012: The staff section in Hindi

## Status

Accepted (2026-12-14), by the user.

<!-- Proposed → Accepted (by the user), or Superseded by ADR-NNN. -->

## Date

2026-12-04

## Context

The people at the counter, the staff, managers and owners of a café, may read Hindi more easily than English. The app had
no translation at all: about 400 English texts are written inline in the `/staff` board and the `/manage` pages, and the
existing tests assert on that English. Constraints: the primary device is a low- to mid-range Android phone on a slow
connection (`client/perf-budget.json`, 170 KB gzipped initial JS); the customer app stays English; names and what staff
type for customers (the outage message, a special day's label) are data, not interface; the server's error messages
arrive in English.

## Options considered

1. **A translation library (`react-i18next`).** Plurals, namespaces, interpolation and tooling for free. It adds bytes to
   the first download that the English-only customer app never needs, and a key per text to name and keep in step.
2. **English text as the key, a small in-house `t()`, a lazy Hindi catalog.** A small module, no dependency; English
   needs no catalog and a text without Hindi shows as written. Costs: no plural rules (Hindi forms are written as separate
   texts where they differ) and a rewording of the English orphans its Hindi unless a test says so.
3. **Hindi from the profile (a server column).** Follows the person across phones. Needs a migration and an API field for
   a preference a café's shared counter phone mostly does not need.
4. **A Hindi-only staff section.** Rejected at once: English-reading staff exist, and the request was "as well".

## Decision

Option 2, with the language kept on the device (`khanha_lang`, chosen with `LangSwitch` in the staff header and top bar).

- English text is the key: `t('Mark Ready')`, `{name}` placeholders filled in one pass. A text a rules file returns is
  marked `tr()` and shown through `t()`; a rules function with a value takes an optional `t`.
- Only the staff routes provide a language (`LangGate`, and `App.tsx` around the shell's top bar and tabs), so customer pages
  and shared components on them stay English whatever the device saved.
- The catalog (`i18n/hi.ts`) is its own chunk, fetched when Hindi is first shown. A first visit waits for it at most `CATALOG_WAIT_MS`
  (4 s), then shows English and turns Hindi when it lands; a page once shown is never put back behind the placeholder.
  If it cannot load the screen is English and the choice is kept, and tapping the saved language tries again; when a retry fails too, `LangSwitch` offers a page reload (a browser may keep a failed import
  cached).
- The server's fixed sentences read in Hindi by their exact English text (`i18n/serverMessages.ts`); anything else is
  shown as the server wrote it. A test holds each of them to the server's source.
- Two tests keep the work honest, because English is the default and nothing else notices: every `t()`/`tr()` text has
  Hindi (and no Hindi text lost its English), and no English text is left bare in a staff file.
- Digits, prices and dates stay as `en-IN` formats. No webfont: Android and the desktop systems ship Devanagari.

## Consequences

- A new staff text costs one `t()` call and one Hindi line; forgetting either fails the suite.
- A Hindi-reading person must review the wording; the glossary in the pull request fixes the terms (ऑर्डर, मेन्यू, स्टोर).
- Plural-sensitive texts need one entry per form, chosen in the component, never built from a number: `PushSheet` picks
  `t('1 branch updated.')` or `t('{n} branches updated.', { n })`, and the catalog holds both. A new such text follows it;
  a text whose value moves the verb or the word order is one key with a placeholder (`'Collect {amount}'`,
  `'expires {when}'`), so Hindi can reorder it.
- A reworded server message loses its Hindi until `serverMessages.ts` and `hi.ts` follow; the parity test fails first.
- A message kept in state (an error, a refused field) is kept untranslated (`errorText`, `tr()`, the server's text) and
  translated by `t()` where it is drawn, because a switch keeps the page mounted and a stored translation would keep the
  language it was made in.
- The profile, login, join and notifications pages are shared with customers and stay English until a later change gives
  them the same treatment.
- The language switch can add a row to the staff header on a 390px phone (the header wraps there already).

## Links

- [FRONTEND_STRUCTURE.md "Language"](../FRONTEND_STRUCTURE.md#language-the-staff-section), [COMPONENTS.md](../COMPONENTS.md),
  [TESTING.md "The Hindi guards"](../TESTING.md#the-hindi-guards-client).
