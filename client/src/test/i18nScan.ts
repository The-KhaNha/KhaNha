import ts from 'typescript';

/*
 * Test-only: reads source files for i18n/coverage.test.ts. It parses with the TypeScript compiler instead of matching
 * text, so a `t` that is a parameter, a string in a type, or a class list is never mistaken for copy.
 */

export interface RawEnglish {
  line: number;
  text: string;
}

/** Props and attributes whose string is shown to a person. A new one belongs here the day a component takes it. */
const COPY_ATTRS = new Set([
  'label',
  'title',
  'description',
  'placeholder',
  'message',
  'aria-label',
  'alt',
  'actionLabel',
  'confirmLabel',
  'retryLabel',
  'heading',
  'hint',
  'note',
  'text',
  'error',
]);
const COPY_PROPS = new Set([
  'label',
  'title',
  'description',
  'message',
  'actionLabel',
  'placeholder',
  'heading',
  'hint',
  'note',
  'retryLabel',
  'confirmLabel',
  'text',
  'error',
]);
/** `map.get('x')`, `list.includes('x')`: the string is a key, not copy. */
const LOOKUP_METHODS = new Set([
  'includes',
  'has',
  'get',
  'set',
  'add',
  'delete',
  'startsWith',
  'endsWith',
  'indexOf',
  'hasOwn',
  'getItem',
  'setItem',
  'removeItem',
  'getAttribute',
  'setAttribute',
  'closest',
  'querySelector',
]);
/** Properties that carry what the customer reads, inside data the staff section shares (orderStatus.ts). */
const CUSTOMER_PROPS = new Set(['customerTitle', 'customerCopy']);
const COMPARISONS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** A lowercase identifier (`name`, `addressLine`): what a helper is called with, not what a person reads. */
const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
/** A setter named for what it holds: `setError('…')`, `setFieldErrors({…})`, `setNotice('…')`. */
const MESSAGE_SETTER = /^set\w*(Errors?|Message|Notice)$/;
/** Text kept where a value is made: a capitalised word, or several lower-case words ("not counted"). */
const WORDS_AS_VALUE = /^(?:[A-Z][a-z]{2,}|[a-z]+(?: [a-z]+)+$)/;
/** Two letters is a label: "No", "Go", "OK". One is a symbol (a unit, a multiplication sign). */
const WORD = /[A-Za-z]{2,}/;
/** `READY`, `PLACED_AT`: a status or a constant. Two capitals is a label ("OK"), not an id. */
const ID_LIKE = /^[A-Z0-9_]{3,}$/;
/** "Enter a whole number": a capitalised word, then more words. Class lists and identifiers start in lower case. */
const SENTENCE = /^[A-Z][a-z]+[\s,'’]+[A-Za-z]/;

const parse = (source: string) =>
  ts.createSourceFile('scan.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

const isTranslator = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  (node.expression.text === 't' || node.expression.text === 'tr');

const isQuiet = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  (node.expression.expression.text === 'logger' || node.expression.expression.text === 'console');

type Literal = ts.StringLiteral | ts.NoSubstitutionTemplateLiteral;
const isLiteral = (node: ts.Node): node is Literal =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

export function translationCalls(source: string): { keys: string[]; problems: string[] } {
  const sf = parse(source);
  const keys: string[] = [];
  const problems: string[] = [];
  const at = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (isTranslator(node)) {
      const name = (node.expression as ts.Identifier).text;
      const arg = node.arguments[0];
      if (arg && isLiteral(arg)) keys.push(arg.text);
      else if (
        name === 't' &&
        arg &&
        (ts.isIdentifier(arg) ||
          ts.isPropertyAccessExpression(arg) ||
          ts.isElementAccessExpression(arg) ||
          ts.isCallExpression(arg))
      ) {
        // A text that a rules file marked with tr(): its own call is where the key is read.
      } else problems.push(`line ${at(node)}: ${name}() needs a plain string literal`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { keys, problems };
}

/**
 * Every string literal in a source file, decoded (an escaped quote is the quote), as a whole: a message the source
 * extends ("… Refresh and retry.") is not the shorter sentence, which a substring search would call found.
 */
export function stringLiterals(source: string): Set<string> {
  const out = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (isLiteral(node)) out.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return out;
}

/**
 * Lines where a message setter is handed a `t(...)` result. The state would then hold a sentence already in the
 * language of that moment, and keep it through a switch; it should hold the untranslated message (`tr()`, the
 * server's text, `errorText`) and draw it with `t()`. A `tr()` is fine: it returns its argument.
 */
export function keptTranslated(source: string): number[] {
  const sf = parse(source);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      MESSAGE_SETTER.test(node.expression.text)
    ) {
      const translates = (inner: ts.Node): boolean =>
        (ts.isCallExpression(inner) &&
          ts.isIdentifier(inner.expression) &&
          inner.expression.text === 't') ||
        ts.forEachChild(inner, (child) => translates(child) || undefined) === true;
      if (node.arguments.some(translates))
        lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

export const placeholders = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? ''))].sort();

export function rawEnglish(source: string): RawEnglish[] {
  const sf = parse(source);
  const found = new Map<number, RawEnglish>();
  const add = (pos: number, text: string) => {
    if (!found.has(pos))
      found.set(pos, { line: sf.getLineAndCharacterOfPosition(pos).line + 1, text });
  };

  const isLookup = (node: ts.Node): boolean => {
    const parent = node.parent;
    if (ts.isBinaryExpression(parent)) return COMPARISONS.has(parent.operatorToken.kind);
    if (ts.isCaseClause(parent)) return true;
    if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === node;
    return (
      ts.isCallExpression(parent) &&
      ts.isPropertyAccessExpression(parent.expression) &&
      LOOKUP_METHODS.has(parent.expression.name.text)
    );
  };

  /** The static English in an expression: not inside t/tr/logger calls, comparisons or lookups, nor inside JSX. */
  const literalsIn = (root: ts.Node): { node: ts.Node; text: string }[] => {
    const out: { node: ts.Node; text: string }[] = [];
    const visit = (node: ts.Node): void => {
      if (isTranslator(node) || isQuiet(node)) return;
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))
        return;
      if (isLiteral(node)) {
        if (!isLookup(node)) out.push({ node, text: node.text });
        return;
      }
      if (ts.isTemplateExpression(node)) {
        out.push({
          node,
          text: node.head.text + node.templateSpans.map((s) => s.literal.text).join(''),
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
    return out;
  };

  const flagCopy = (root: ts.Node, word: RegExp, keepIds = false) => {
    for (const { node, text } of literalsIn(root)) {
      const handedToHelper = !keepIds && ts.isCallExpression(node.parent) && IDENTIFIER.test(text);
      if (word.test(text) && !ID_LIKE.test(text) && !handedToHelper)
        add(node.getStart(sf), text.trim());
    }
  };

  const walk = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isTypeNode(node) ||
      isTranslator(node) ||
      isQuiet(node)
    )
      return;

    if (ts.isJsxText(node)) {
      if (WORD.test(node.text))
        add(node.pos + (node.text.length - node.text.trimStart().length), squash(node.text));
    } else if (ts.isJsxAttribute(node)) {
      const name = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(sf);
      if (COPY_ATTRS.has(name) && node.initializer) flagCopy(node.initializer, WORD);
    } else if (ts.isJsxExpression(node) && node.expression) {
      if (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
        flagCopy(node.expression, WORD);
    } else if (ts.isPropertyAssignment(node) && isCustomerProp(node)) {
      return;
    } else if (ts.isPropertyAssignment(node)) {
      const name = ts.isIdentifier(node.name)
        ? node.name.text
        : ts.isStringLiteral(node.name)
          ? node.name.text
          : '';
      if (COPY_PROPS.has(name)) flagCopy(node.initializer, WORD);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      MESSAGE_SETTER.test(node.expression.text)
    ) {
      for (const arg of node.arguments) flagCopy(arg, WORD, true);
    } else if (isLiteral(node)) {
      const own = !ts.isJsxAttribute(node.parent) && !isLookup(node);
      if (
        own &&
        (SENTENCE.test(node.text) ||
          (inValuePosition(node) && WORDS_AS_VALUE.test(node.text) && !ID_LIKE.test(node.text)))
      )
        add(node.getStart(sf), node.text);
    } else if (ts.isTemplateExpression(node)) {
      const text = node.head.text + node.templateSpans.map((s) => s.literal.text).join('');
      if (SENTENCE.test(text) || /^[A-Z][a-z]{2,}/.test(node.head.text))
        add(node.getStart(sf), text);
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return [...found.values()];
}

const isCustomerProp = (node: ts.PropertyAssignment) =>
  ts.isIdentifier(node.name) && CUSTOMER_PROPS.has(node.name.text);

/** Where a text is made rather than compared or looked up: returned, chosen in a branch, kept in a constant. */
const inValuePosition = (node: ts.Node): boolean => {
  const parent = node.parent;
  return (
    ts.isReturnStatement(parent) ||
    (ts.isConditionalExpression(parent) && parent.condition !== node) ||
    (ts.isVariableDeclaration(parent) && parent.initializer === node) ||
    (ts.isArrowFunction(parent) && parent.body === node)
  );
};

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
