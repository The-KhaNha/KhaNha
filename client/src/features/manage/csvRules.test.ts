import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { VALIDATION } from '../config/fallbacks';
import { CSV_TEMPLATE, importRows, readMenuCsv, type CsvRow } from './csvRules';

const read = (text: string) => {
  const result = readMenuCsv(text);
  if (!result.rows) throw new Error(result.error.message);
  return result;
};

describe('readMenuCsv', () => {
  it('reads quoted commas, doubled quotes, a line break inside quotes, a byte-order mark and blank lines', () => {
    const { rows, bad } = read(
      '\uFEFFName,price,description\r\n"Chai, masala",20,"The ""best""\r\nin town"\r\n\r\n,,\r\nTea,10,\r\n',
    );
    expect(bad).toEqual([]);
    expect(rows.map((r) => [r.line, r.input.name, r.input.description])).toEqual([
      [2, 'Chai, masala', 'The "best"\nin town'],
      [6, 'Tea', ''],
    ]);
  });

  it('maps every column to the create fields, leaving blank stock and minutes out', () => {
    const { rows } = read(CSV_TEMPLATE);
    expect(rows[0]!.input).toEqual({
      name: 'Masala Chai',
      price: 20,
      category: 'Drinks',
      description: 'Milk tea with ginger, cardamom',
      diet: 'VEG',
      isPopular: true,
    });
    expect(rows[1]!.input).toMatchObject({ stockQuantity: 25, prepOffsetMinutes: 5 });
    expect(read('name,price\nTea,10').rows[0]!.input).toMatchObject({
      category: null,
      diet: null,
    });
  });

  it.each([
    ['Tea,12.5', 'Enter the price in whole rupees.'],
    ['Tea,', 'Enter the price in whole rupees.'],
    [`Tea,${VALIDATION.menuItem.priceMax + 1}`, 'Price must be from ₹{min} to ₹{max}.'],
    ['T,10', 'Name must be at least {min} characters.'],
    [`${'x'.repeat(VALIDATION.menuItem.nameMax + 1)},10`, 'Name must be at most {max} characters.'],
    ['Tea,10,extra', 'More values than columns: put quotes around a value that has a comma.'],
  ])('refuses the row %s and keeps the others', (row, message) => {
    const { rows, bad } = read(`name,price\n${row}\nCoffee,30`);
    expect(bad).toMatchObject([{ line: 2, message }]);
    expect(rows.map((r) => r.name)).toEqual(['Coffee']);
  });

  // The server's text rules (server/src/schemas/common.ts): what it would refuse must not look ready.
  it.each(['A\u200b', 'A\ufe0f', '\u200b\u200b'])(
    'counts only what draws in the name %j',
    (name) => {
      const { rows, bad } = read(`name,price\n${name},10`);
      expect(bad).toMatchObject([{ line: 2, message: 'Name must be at least {min} characters.' }]);
      expect(rows).toEqual([]);
    },
  );

  it('sends text as the server stores it, and reads a category that draws nothing as none', () => {
    const { rows } = read(
      'name,price,category,description\n\u200bTea\u200b,10,\u200b,\u2060Hot\u200b\nChai,10,\ufe0f,\nPuff,10,\u200bSnacks,',
    );
    expect(rows.map((r) => [r.name, r.input.category, r.input.description])).toEqual([
      ['Tea', null, 'Hot'],
      ['Chai', null, ''],
      ['Puff', 'Snacks', ''],
    ]);
    expect(rows[0]!.input.name).toBe('Tea');
  });

  it.each([
    ['', 'The file is empty.'],
    ['name,price\n', 'The file has no items under the header.'],
    ['name\nTea', 'The header needs the columns name and price.'],
    ['name,price,colour\n', 'Unknown column in the header: {column}.'],
    ['name,price,name\n', 'The column {column} appears twice in the header.'],
    ['name,price\n"Tea,10', 'A quoted value is never closed.'],
  ])('refuses the file %j', (text, message) => {
    expect(readMenuCsv(text).error?.message).toBe(message);
  });
});

describe('importRows', () => {
  afterEach(() => vi.useRealTimers());
  const rows = (n: number): CsvRow[] =>
    Array.from({ length: n }, (_, i) => ({
      line: i + 2,
      name: `Item ${i}`,
      input: {
        name: `Item ${i}`,
        price: 10,
        description: '',
        category: null,
        diet: null,
        isPopular: false,
      },
    }));
  type Send = (inputs: { name: string }[]) => Promise<unknown>;
  const run = (list: CsvRow[], send: Send) => {
    const progress = vi.fn();
    const controller = new AbortController();
    const done = importRows(list, send, {
      signal: controller.signal,
      onProgress: progress,
      onWait: vi.fn(),
    });
    return { done, progress, controller };
  };
  const max = VALIDATION.menuItem.importMax;

  it('sends batches one after another, and names the rows a refused batch was refused for', async () => {
    let out = 0;
    let most = 0;
    const sizes: number[] = [];
    const { done, progress } = run(rows(2 * max + 1), async (inputs) => {
      most = Math.max(most, ++out);
      await Promise.resolve();
      out--;
      sizes.push(inputs.length);
      if (sizes.length === 2)
        throw new ApiError(400, 'VALIDATION_ERROR', 'Name is taken.', {
          kind: 'rows',
          rows: [{ index: 3, message: 'Name is taken.' }],
        });
    });
    const result = await done;
    expect(sizes).toEqual([max, max, 1]);
    expect(most).toBe(1);
    expect(result.added).toBe(max + 1);
    expect(result.failed).toHaveLength(max);
    expect(result.failed[3]).toEqual({
      line: max + 5,
      name: `Item ${max + 3}`,
      message: 'Name is taken.',
    });
    expect(result.failed[0]!.message).toBe('Not added: another row sent with it was refused.');
    expect(progress).toHaveBeenLastCalledWith(2 * max + 1);
  });

  it('keeps each request under the body limit, however long the text', async () => {
    const long = rows(max).map((row) => ({
      ...row,
      input: { ...row.input, description: 'ा'.repeat(VALIDATION.menuItem.descriptionMax) },
    }));
    const send = vi.fn<Send>().mockResolvedValue({});
    await expect(run(long, send).done).resolves.toEqual({ added: max, failed: [] });
    expect(send.mock.calls.length).toBeGreaterThan(1);
    for (const [items] of send.mock.calls)
      expect(new TextEncoder().encode(JSON.stringify({ items })).length).toBeLessThan(100 * 1024);
  });

  it('waits out a 429 as long as the API says, then sends the same batch again', async () => {
    vi.useFakeTimers();
    const send = vi
      .fn<Send>()
      .mockRejectedValueOnce(
        new ApiError(429, 'RATE_LIMITED', 'Slow down', {
          kind: 'rateLimit',
          retryAfterSeconds: 7,
        }),
      )
      .mockResolvedValue({});
    const { done } = run(rows(2), send);
    await vi.advanceTimersByTimeAsync(6999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toEqual({ added: 2, failed: [] });
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  // A 503 UPSTREAM_UNAVAILABLE can follow a committed insert (the database's answer was lost), like no answer at all.
  it.each([
    new ApiError(0, 'UNREACHABLE', 'offline'),
    new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'Try again shortly.'),
  ])('stops at an unknown outcome ($code) and lists what was not sent', async (error) => {
    const send = vi.fn<Send>().mockRejectedValue(error);
    const { done } = run(rows(max + 1), send);
    const result = await done;
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.failed).toHaveLength(max + 1);
    expect(result.failed[0]!.message).toBe(
      'No answer from the server: check the menu before adding it again.',
    );
    expect(result.failed[max]!.message).toBe('Not sent.');
  });

  it('stops during a wait without sending again', async () => {
    const send = vi.fn<Send>().mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Slow down'));
    const { done, controller } = run(rows(3), send);
    await Promise.resolve();
    controller.abort();
    const result = await done;
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ added: 0 });
    expect(result.failed).toHaveLength(3);
  });
});
