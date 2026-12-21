import { describe, expect, it } from 'vitest';
import { sqlStatement } from '../setup/sqlStatement';

// localSql wraps a row-returning statement in json_agg and runs anything else bare: a wrong answer here silently
// drops rows (a query read as a write) or runs a second statement nobody sees.
describe('sqlStatement', () => {
  it.each([
    ['select 1 as ok', true],
    ['-- context\nselect 1 as ok', true],
    ['/* context */ select 1 as ok', true],
    ['  with x as (select 1) select * from x', true],
    ['delete from t returning id', true],
    ['truncate t', false],
    ["update t set note = 'returning' where id = 1", false],
  ])('%j returns rows: %s', (sql, rows) => {
    expect(sqlStatement(sql).returnsRows).toBe(rows);
  });

  it('takes a `;` in a literal, a comment or a dollar quote for text, and drops only the terminal one', () => {
    expect(sqlStatement("select ';' as value").body).toBe("select ';' as value");
    expect(sqlStatement('select 1 -- a; comment').body).toBe('select 1 -- a; comment');
    expect(sqlStatement('select $$a;b$$ as v').returnsRows).toBe(true);
    expect(sqlStatement('select 1; -- final comment').body).toBe('select 1');
    expect(sqlStatement('select 1;\n').body).toBe('select 1');
  });

  it('refuses a second statement, even one behind a quoted `--`', () => {
    expect(() => sqlStatement('select 1; select 2')).toThrow(/one statement/);
    expect(() => sqlStatement("delete from t where c = '--'; drop table u")).toThrow(
      /one statement/,
    );
  });
});
