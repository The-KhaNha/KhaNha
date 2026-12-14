import { describe, expect, it } from 'vitest';
import {
  keptTranslated,
  placeholders,
  rawEnglish,
  stringLiterals,
  translationCalls,
} from './i18nScan';

describe('translationCalls', () => {
  it('reads the literal key of t(), tr() and a call split over lines', () => {
    const { keys, problems } = translationCalls(`
      const a = t('Save');
      const b = tr("Mark Ready");
      const c = t(
        'Updated {ago}',
        { ago },
      );
      const d = t(\`Plain template\`);
    `);
    expect(keys).toEqual(['Save', 'Mark Ready', 'Updated {ago}', 'Plain template']);
    expect(problems).toEqual([]);
  });

  it('unescapes the quote inside a key', () => {
    expect(translationCalls(`t('Can\\'t save')`).keys).toEqual(["Can't save"]);
  });

  it('ignores calls that are not the translator: methods, longer names, useT', () => {
    const { keys } = translationCalls(`x.t('no'); set('no'); get('no'); useT(); format('no');`);
    expect(keys).toEqual([]);
  });

  it('lets t() take a value that was marked with tr() elsewhere', () => {
    const { keys, problems } = translationCalls(`t(msg); t(statusMeta(s).label);`);
    expect(keys).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('reports a key that is built at run time, since no catalog can hold it', () => {
    const { problems } = translationCalls(
      'const a = t(`Hello ${name}`); const b = t("a" + b); const c = tr(x);',
    );
    expect(problems).toHaveLength(3);
  });
});

describe('keptTranslated', () => {
  // CodeRabbit on #260: errors stored already translated kept the language they were made in.
  it('flags a message setter handed a translated sentence, however it is nested', () => {
    expect(keptTranslated(`setError(t('Saved'));`)).toEqual([1]);
    expect(keptTranslated(`\nsetFormError(ok ? t('A') : null);`)).toEqual([2]);
    expect(keptTranslated(`setFieldErrors({ price: t('Enter a number.', { n }) });`)).toEqual([1]);
    expect(keptTranslated(`setErrors((e) => ({ ...e, name: t('Short') }));`)).toEqual([1]);
  });

  it('leaves a setter that keeps the message untranslated, and setters that are not for messages', () => {
    expect(
      keptTranslated(`setError(tr('Saved')); setError(errorText(err)); setError(null);`),
    ).toEqual([]);
    expect(keptTranslated(`setFieldErrors({ [field]: err.message });`)).toEqual([]);
    expect(keptTranslated(`setLabel(t('Saved')); setBusy(t('x') === 'x');`)).toEqual([]);
  });
});

describe('placeholders', () => {
  it('lists the {names} of a text, sorted and once each', () => {
    expect(placeholders('{b} of {a}, {b}')).toEqual(['a', 'b']);
    expect(placeholders('plain')).toEqual([]);
  });
});

describe('stringLiterals', () => {
  it('lists whole decoded literals, in any quote style', () => {
    const found = stringLiterals(`a('One.'); b("Two's"); c(\`Three\`); d('Can\\'t');`);
    expect([...found]).toEqual(['One.', "Two's", 'Three', "Can't"]);
  });

  // CodeRabbit on #260: a message the server extended still "contained" the shorter sentence it was held to.
  it('does not find a sentence inside a longer literal, or one built with a value', () => {
    const found = stringLiterals(
      "bad('That stock change is not valid. Refresh stock and retry.'); n(`Only ${n} left`);",
    );
    expect(found.has('That stock change is not valid.')).toBe(false);
    expect(found.has('That stock change is not valid. Refresh stock and retry.')).toBe(true);
  });
});

const flagged = (source: string) => rawEnglish(source).map((f) => f.text);

describe('rawEnglish: English that no t() or tr() covers', () => {
  it('flags JSX text, however short the element, and the English around an expression', () => {
    expect(flagged(`<p>Save</p>`)).toEqual(['Save']);
    expect(flagged(`<p>Updated {ago}</p>`)).toEqual(['Updated']);
  });

  // CodeRabbit on #260: the first version wanted three letters, so a two-letter label slipped through both guards.
  it('flags a two-letter label in JSX text and in a copy attribute', () => {
    expect(flagged(`<Button>No</Button>`)).toEqual(['No']);
    expect(flagged(`<Input label="Go" />`)).toEqual(['Go']);
    expect(flagged(`<Button>OK</Button>`)).toEqual(['OK']);
    expect(flagged(`<Button confirmLabel="OK" hint={x ? 'No' : 'Go'} />`)).toEqual([
      'OK',
      'No',
      'Go',
    ]);
  });

  it('still leaves one letter, symbols and numbers alone', () => {
    expect(flagged(`<p>×</p>`)).toEqual([]);
    expect(flagged(`<p>₹ 5 / 6 · a</p>`)).toEqual([]);
    expect(flagged(`<Input label="x" />`)).toEqual([]);
  });

  it('leaves whitespace, expressions and translated text alone', () => {
    expect(flagged(`<p>  {n}  </p>`)).toEqual([]);
    expect(flagged(`<p>{t('Save')}</p>`)).toEqual([]);
  });

  it('flags a copy attribute and leaves layout attributes alone', () => {
    expect(flagged(`<Button label="Save" />`)).toEqual(['Save']);
    expect(flagged(`<Input aria-label="Search orders" placeholder="Type here" />`)).toEqual([
      'Search orders',
      'Type here',
    ]);
    expect(flagged(`<A title={ok ? 'Done' : 'Failed'} />`)).toEqual(['Done', 'Failed']);
    expect(
      flagged(`<a className="flex items-center" to="/profile" type="button" role="group" />`),
    ).toEqual([]);
    expect(flagged(`<Button label={t('Save')} aria-label={tr('Save')} />`)).toEqual([]);
  });

  it('flags a string in a children expression but not a comparison, a lookup or an id', () => {
    expect(flagged(`<p>{ok ? 'Done' : 'Failed'}</p>`)).toEqual(['Done', 'Failed']);
    expect(flagged(`<p>{o.status === 'PLACED' && <b />}</p>`)).toEqual([]);
    expect(flagged(`<p>{ids.includes('abc') && map['key']}</p>`)).toEqual([]);
    expect(flagged(`<p>{cond && 'READY_NOW'}</p>`)).toEqual([]);
  });

  it('does not read a lowercase id handed to a helper as copy, but still reads a lowercase word in a branch', () => {
    expect(flagged(`<p>{field('name', t('Name'), max)}</p>`)).toEqual([]);
    expect(flagged(`<p>{n === 1 ? 'item' : 'items'}</p>`)).toEqual(['item', 'items']);
  });

  it('flags copy properties of an object and wants them marked with tr()', () => {
    expect(flagged(`const a = { label: 'Board', actionLabel: 'Mark Ready' };`)).toEqual([
      'Board',
      'Mark Ready',
    ]);
    expect(flagged(`const a = { label: tr('Board'), key: 'board' };`)).toEqual([]);
  });

  it('flags a capitalised sentence anywhere, such as a rule returning its message', () => {
    expect(flagged(`const f = (n) => n < 0 ? 'Enter a whole number' : null;`)).toEqual([
      'Enter a whole number',
    ]);
    expect(flagged('const f = `Total ${n} items`;')).toEqual(['Total  items']);
  });

  it('leaves what is not copy: loggers, imports, types, ids, class lists, translated text', () => {
    expect(flagged(`logger.error('Could not save the order');`)).toEqual([]);
    expect(flagged(`import x from 'a b';`)).toEqual([]);
    expect(flagged(`type S = 'Not found' | 'Other thing';`)).toEqual([]);
    expect(flagged(`const s = 'PLACED'; const c = 'flex items-center gap-2';`)).toEqual([]);
    expect(flagged(`t('Enter a whole number'); tr('Could not save');`)).toEqual([]);
  });

  // Review of the whole branch: a probe of inputs the first version did not cover. `text` (ConfirmSheet) and `error`
  // (Input) are exactly the props these screens use for sentences.
  it('flags the copy props text and error', () => {
    expect(flagged(`<ConfirmSheet text="It disappears from the store list." />`)).toEqual([
      'It disappears from the store list.',
    ]);
    expect(flagged(`<Input error="Enter a whole number." />`)).toEqual(['Enter a whole number.']);
    expect(flagged(`const a = { text: 'Sold out', error: 'Invalid' };`)).toEqual([
      'Sold out',
      'Invalid',
    ]);
  });

  it('flags a message handed to a setter named for errors, messages and notices', () => {
    expect(flagged(`setError('Invalid');`)).toEqual(['Invalid']);
    expect(flagged(`setFormError('Not allowed here');`)).toEqual(['Not allowed here']);
    expect(flagged(`setNotice('saved');`)).toEqual(['saved']);
    expect(flagged(`setError(t('Invalid')); setError(err.message); setError(null);`)).toEqual([]);
  });

  it('flags a word that is returned, chosen in a branch or kept in a constant outside JSX', () => {
    expect(flagged(`const LABEL = 'Paused';`)).toEqual(['Paused']);
    expect(flagged(`const f = (x) => (x ? 'Closed' : 'Open');`)).toEqual(['Closed', 'Open']);
    expect(flagged(`function f() { return 'not counted'; }`)).toEqual(['not counted']);
    expect(flagged(`const f = () => 'Offline';`)).toEqual(['Offline']);
  });

  it('leaves ids, codes and class lists alone there', () => {
    expect(
      flagged(
        `const s = x ? 'READY' : 'orders'; const c = 'flex items-center'; function g() { return 'PLACED'; }`,
      ),
    ).toEqual([]);
    expect(flagged(`const k = x ? tr('Closed') : t('Open');`)).toEqual([]);
  });

  it('reports the line it found it on', () => {
    expect(rawEnglish(`const a = 1;\n\n<p>Save</p>;`)).toEqual([{ line: 3, text: 'Save' }]);
  });
});
