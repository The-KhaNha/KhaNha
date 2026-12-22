// What localSql (helpers.ts) needs to know about the SQL it is given, without a database: pure, so
// test/unit/sql-statement.safe.test.ts checks it directly.

// A comment or a quoted run (string, quoted identifier, dollar quote): its `;`, `--` or keywords are not code.
const QUOTED_OR_COMMENT =
  /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|(\$\w*\$)[\s\S]*?\1/y;

/**
 * One statement, ready to run: `body` without its terminal `;`, and whether it returns rows (a query, or a write with
 * `returning`). Throws on a second statement, which would hide all but one result.
 */
export function sqlStatement(sql: string): { body: string; returnsRows: boolean } {
  // The code with every comment and quoted run blanked to spaces, so positions still match `sql`.
  let code = '';
  const separators: number[] = [];
  for (let i = 0; i < sql.length;) {
    QUOTED_OR_COMMENT.lastIndex = i;
    const skipped = QUOTED_OR_COMMENT.exec(sql);
    if (skipped) {
      code += ' '.repeat(skipped[0].length);
      i += skipped[0].length;
      continue;
    }
    if (sql[i] === ';') separators.push(i);
    code += sql[i];
    i += 1;
  }
  const last = separators.at(-1);
  const terminal = last !== undefined && code.slice(last + 1).trim() === '';
  if (separators.length > (terminal ? 1 : 0))
    throw new Error('localSql runs one statement; use localExec for several.');
  const head = (terminal ? code.slice(0, last) : code).trim();
  return {
    body: terminal ? sql.slice(0, last) : sql,
    returnsRows: /^(select|with|values|table)\b/i.test(head) || /\breturning\b/i.test(head),
  };
}
