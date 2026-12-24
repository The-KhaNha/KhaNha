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
  const run = (list: CsvRow[], send: (input: { name: string }) => Promise<unknown>) => {
    const progress = vi.fn();
    const controller = new AbortController();
    const done = importRows(list, send, {
      signal: controller.signal,
      onProgress: progress,
      onWait: vi.fn(),
    });
    return { done, progress, controller };
  };

  it('sends two at a time and names a refused row with the server message', async () => {
    let out = 0;
    let most = 0;
    const { done, progress } = run(rows(200), async ({ name }) => {
      most = Math.max(most, ++out);
      await Promise.resolve();
      out--;
      if (name === 'Item 3') throw new ApiError(400, 'VALIDATION', 'Name is taken.');
    });
    await expect(done).resolves.toEqual({
      added: 199,
      failed: [{ line: 5, name: 'Item 3', message: 'Name is taken.' }],
    });
    expect(most).toBe(2);
    expect(progress).toHaveBeenLastCalledWith(200);
  });

  it('waits out a 429 as long as the API says, then sends the same row again', async () => {
    vi.useFakeTimers();
    const send = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(429, 'RATE_LIMITED', 'Slow down', {
          kind: 'rateLimit',
          retryAfterSeconds: 7,
        }),
      )
      .mockResolvedValue({});
    const { done } = run(rows(1), send);
    await vi.advanceTimersByTimeAsync(6999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toEqual({ added: 1, failed: [] });
  });

  it('stops at an unreachable server and lists what was not sent', async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    const { done } = run(rows(5), send);
    const result = await done;
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.failed.map((f) => f.message)).toEqual([
      'No answer from the server: check the menu before adding it again.',
      'No answer from the server: check the menu before adding it again.',
      'Not sent.',
      'Not sent.',
      'Not sent.',
    ]);
  });

  it('stops during a wait without sending again', async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Slow down'));
    const { done, controller } = run(rows(3), send);
    await Promise.resolve();
    controller.abort();
    const result = await done;
    expect(send).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ added: 0 });
    expect(result.failed).toHaveLength(3);
  });
});
