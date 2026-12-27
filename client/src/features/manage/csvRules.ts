import { errorText } from '../../lib/errorText';
import { tr, type Vars } from '../../lib/i18n';
import { ApiError } from '../../services/api';
import type { MenuItemImport } from '../../services/manageMenu';
import type { Diet } from '../../types/api';
import { optionalText, trimBlank, visibleLength } from '../auth/validation';
import { VALIDATION } from '../config/fallbacks';
import { parsePrice, parseWhole } from './menuRules';

const {
  nameMin,
  nameMax,
  descriptionMax,
  categoryMax,
  priceMin,
  priceMax,
  stockMax,
  prepOffsetMax,
  importMax,
} = VALIDATION.menuItem;

/** The header's column names: the create route's fields, less the photo. */
export const CSV_COLUMNS = [
  'name',
  'price',
  'category',
  'description',
  'diet',
  'isPopular',
  'stockQuantity',
  'prepOffsetMinutes',
] as const;
type Column = (typeof CSV_COLUMNS)[number];

/** The downloadable example. The byte-order mark makes spreadsheet apps read it (and keep it) as UTF-8. */
export const CSV_TEMPLATE = `\uFEFF${CSV_COLUMNS.join(',')}
Masala Chai,20,Drinks,"Milk tea with ginger, cardamom",VEG,yes,,
Veg Puff,30,Snacks,,VEG,no,25,5
`;

/** Why a row was refused: a key for `t()` with its values, or the server's own sentence. */
export interface Reason {
  message: string;
  vars?: Vars;
}

export interface CsvRow {
  /** The line of the file the row starts on, counting from 1 (the header). */
  line: number;
  name: string;
  input: MenuItemImport;
}

export interface RowProblem extends Reason {
  line: number;
  name: string;
}

export type CsvResult =
  { error: Reason; rows?: undefined } | { error?: undefined; rows: CsvRow[]; bad: RowProblem[] };

/** RFC 4180 records with their starting lines; blank lines are dropped. Null when a quote is never closed. */
export function parseCsv(text: string): { line: number; cells: string[] }[] | null {
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const end = () => {
    cells.push(cell);
    // A spreadsheet writes an empty row as bare commas: that is a blank line too.
    if (cells.some((c) => c.trim() !== '')) records.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === '\n') line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') {
      end();
      start = line;
    } else cell += char;
  }
  if (quoted) return null;
  end();
  return records;
}

const DIETS: Diet[] = ['VEG', 'EGG', 'NON_VEG'];
const YES = ['yes', 'true', '1'];
const NO = ['', 'no', 'false', '0'];

function readRow(value: (column: Column) => string): MenuItemImport | Reason {
  const name = value('name');
  // As the API counts: what draws and code points (the database's count) for the minimum, UTF-16 units for the maximum.
  if (visibleLength(name) < nameMin || Array.from(name).length < nameMin)
    return { message: tr('Name must be at least {min} characters.'), vars: { min: nameMin } };
  if (name.length > nameMax)
    return { message: tr('Name must be at most {max} characters.'), vars: { max: nameMax } };
  const description = value('description');
  if (description.length > descriptionMax)
    return {
      message: tr('Description must be at most {max} characters.'),
      vars: { max: descriptionMax },
    };
  const category = optionalText(value('category'));
  if (category.length > categoryMax)
    return {
      message: tr('Category must be at most {max} characters.'),
      vars: { max: categoryMax },
    };
  const price = parsePrice(value('price'));
  if (price === null) return { message: tr('Enter the price in whole rupees.') };
  if (price < priceMin || price > priceMax)
    return {
      message: tr('Price must be from ₹{min} to ₹{max}.'),
      vars: { min: priceMin, max: priceMax },
    };
  const dietText = value('diet').toUpperCase().replace(/[- ]/g, '_');
  const diet = DIETS.find((d) => d === dietText) ?? null;
  if (dietText && !diet) return { message: tr('Diet must be VEG, EGG or NON_VEG, or blank.') };
  const popular = value('isPopular').toLowerCase();
  if (!YES.includes(popular) && !NO.includes(popular))
    return { message: tr('isPopular must be yes or no, or blank.') };
  const stockText = value('stockQuantity');
  const stock = parseWhole(stockText, stockMax);
  if (stockText && stock === null)
    return {
      message: tr('stockQuantity must be a whole number from 0 to {max}, or blank.'),
      vars: { max: stockMax },
    };
  const offsetText = value('prepOffsetMinutes');
  const offset = parseWhole(offsetText, prepOffsetMax);
  if (offsetText && offset === null)
    return {
      message: tr('prepOffsetMinutes must be a whole number from 0 to {max}, or blank.'),
      vars: { max: prepOffsetMax },
    };
  return {
    name,
    description,
    price,
    category: category || null,
    diet,
    isPopular: YES.includes(popular),
    ...(stock === null ? {} : { stockQuantity: stock }),
    ...(offset === null ? {} : { prepOffsetMinutes: offset }),
  };
}

export function readMenuCsv(text: string): CsvResult {
  const records = parseCsv(text);
  if (!records) return { error: { message: tr('A quoted value is never closed.') } };
  const [header, ...body] = records;
  if (!header) return { error: { message: tr('The file is empty.') } };
  const columns: Column[] = [];
  for (const cell of header.cells) {
    const written = cell.trim();
    const column = CSV_COLUMNS.find((c) => c.toLowerCase() === written.toLowerCase());
    if (!column && written)
      return {
        error: {
          message: tr('Unknown column in the header: {column}.'),
          vars: { column: written },
        },
      };
    if (column && columns.includes(column))
      return {
        error: {
          message: tr('The column {column} appears twice in the header.'),
          vars: { column },
        },
      };
    columns.push(column!);
  }
  if (!columns.includes('name') || !columns.includes('price'))
    return { error: { message: tr('The header needs the columns name and price.') } };
  if (body.length === 0)
    return { error: { message: tr('The file has no items under the header.') } };

  const rows: CsvRow[] = [];
  const bad: RowProblem[] = [];
  for (const { line, cells } of body) {
    const value = (column: Column) => {
      const at = columns.indexOf(column);
      return at < 0 ? '' : trimBlank(cells[at] ?? '');
    };
    const name = value('name');
    // A value under no column is most often an unquoted comma, which has shifted everything after it.
    const extra = cells.some((c, i) => !columns[i] && c.trim() !== '');
    const read = extra
      ? { message: tr('More values than columns: put quotes around a value that has a comma.') }
      : readRow(value);
    if ('message' in read) bad.push({ line, name, ...read });
    else rows.push({ line, name, input: read });
  }
  return { rows, bad };
}

/** A request's rows stay under this many bytes: the API refuses a body over 100 kB (docs/CONFIGURATION.md). */
const BATCH_BYTES = 90 * 1024;
/** The API's rate-limit window (docs/CONFIGURATION.md RATE_LIMIT_WINDOW_MS), when a 429 does not say how long. */
const WINDOW_SECONDS = 60;

const sleep = (seconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, seconds * 1000);
    signal.addEventListener('abort', done);
  });

export interface ImportResult {
  added: number;
  failed: RowProblem[];
}

/** The rows in file order, cut at the API's most items per request and at its body size. */
function batches(rows: CsvRow[]): CsvRow[][] {
  const encoder = new TextEncoder();
  const all: CsvRow[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row.input)).length + 1;
    const last = all.at(-1);
    if (last && last.length < importMax && bytes + size <= BATCH_BYTES) {
      last.push(row);
      bytes += size;
    } else {
      all.push([row]);
      bytes = size;
    }
  }
  return all;
}

/**
 * Sends the rows through `send`, a batch at a time; the API adds a batch whole or not at all. A 429 waits as long as
 * the API says and sends the same batch again: it is never a failure. An unreachable server, an
 * UPSTREAM_UNAVAILABLE, or `signal`, ends the run: what was not sent is listed. A batch whose outcome is unknown is
 * not sent again by itself, as it may have been added.
 */
export async function importRows(
  rows: CsvRow[],
  send: (inputs: MenuItemImport[]) => Promise<unknown>,
  {
    signal,
    onProgress,
    onWait,
  }: {
    signal: AbortSignal;
    onProgress: (done: number) => void;
    onWait: (waiting: boolean) => void;
  },
): Promise<ImportResult> {
  let added = 0;
  let done = 0;
  let unreachable = false;
  const failed: RowProblem[] = [];
  const fail = ({ line, name }: CsvRow, message: string) => failed.push({ line, name, message });

  const sendBatch = async (batch: CsvRow[]) => {
    while (!signal.aborted && !unreachable) {
      try {
        await send(batch.map((row) => row.input));
        added += batch.length;
        onWait(false);
        return;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
          onWait(true);
          await sleep(err.details?.retryAfterSeconds ?? WINDOW_SECONDS, signal);
          continue;
        }
        // A 503 UPSTREAM_UNAVAILABLE may come after the commit: as unknown as no answer.
        if (err instanceof ApiError && (err.isUnreachable || err.code === 'UPSTREAM_UNAVAILABLE')) {
          unreachable = true;
          const message = tr('No answer from the server: check the menu before adding it again.');
          batch.forEach((row) => fail(row, message));
          return;
        }
        // The rows the server named, by their place in the batch; the others were held back with them.
        const named = new Map(
          (err instanceof ApiError && err.details?.rows?.map((r) => [r.index, r.message])) || [],
        );
        const other = named.size
          ? tr('Not added: another row sent with it was refused.')
          : errorText(err);
        batch.forEach((row, i) => fail(row, named.get(i) ?? other));
        return;
      }
    }
    batch.forEach((row) => fail(row, tr('Not sent.')));
  };

  for (const batch of batches(rows)) {
    await sendBatch(batch);
    onProgress((done += batch.length));
  }
  return { added, failed };
}
