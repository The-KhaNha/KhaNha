import { useEffect, useId, useRef, useState } from 'react';
import { Download, FileUp, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { Sheet } from '../../components/Sheet';
import { formatPrice } from '../../lib/format';
import { tr, useT, type Translate } from '../../lib/i18n';
import { useLeaveWarning } from '../../lib/useLeaveWarning';
import type { MenuItemImport } from '../../services/manageMenu';
import {
  CSV_COLUMNS,
  CSV_TEMPLATE,
  importRows,
  readMenuCsv,
  type CsvResult,
  type CsvRow,
  type ImportResult,
  type RowProblem,
} from './csvRules';
import { DIET } from './pushRules';

interface MenuImportSheetProps {
  /** Creates a batch of items, all or none; throws an ApiError on refusal. */
  onImport: (inputs: MenuItemImport[]) => Promise<unknown>;
  /** After a run, however it ended: the menu is reloaded. */
  onImported: () => void;
  onClose: () => void;
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'menu-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

/** One line of the file per entry: its number and name, then why it was refused or what will be added. */
function Rows({
  rows,
  ...list
}: {
  rows: { line: number; name: string; detail: string }[];
  className?: string;
  tabIndex?: number;
  'aria-label'?: string;
}) {
  const t = useT();
  return (
    <ul {...list} className={`mt-2 divide-y divide-line/70 ${list.className ?? ''}`}>
      {rows.map((row) => (
        <li key={row.line} className="py-2 text-sm">
          <span className="block font-semibold break-words">
            {t('Line {line}', { line: row.line })}
            {row.name && ` · ${row.name}`}
          </span>
          <span className="block break-words text-muted">{row.detail}</span>
        </li>
      ))}
    </ul>
  );
}

const refusals = (rows: RowProblem[], t: Translate) =>
  rows.map((row) => ({ ...row, detail: t(row.message, row.vars) }));

/** What a good row will create, as read from the file. */
function parsed({ input }: CsvRow, t: Translate): string {
  return [
    formatPrice(input.price),
    input.category,
    input.diet && t(DIET[input.diet]),
    input.isPopular && t('Popular'),
    input.stockQuantity !== undefined && t('Stock: {count}', { count: input.stockQuantity }),
    input.prepOffsetMinutes !== undefined &&
      t('Extra time: {count} min', { count: input.prepOffsetMinutes }),
    input.description,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Import CSV" on the Menu tab: choose a file, check the preview, add the good rows, see what was left out. */
export function MenuImportSheet({ onImport, onImported, onClose }: MenuImportSheetProps) {
  const t = useT();
  const titleId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<CsvResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const running = !!progress && !result;
  useLeaveWarning(running);
  // Closed mid-run (Android Back): no further rows are sent.
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  // Which choice is the latest: a slower read of an earlier file must not replace it.
  const picked = useRef(0);
  const choose = async (chosen: File) => {
    const mine = ++picked.current;
    // The earlier preview, and its button, must not outlive the choice of another file.
    setFile(null);
    let next: CsvResult;
    try {
      next = readMenuCsv(await chosen.text());
    } catch {
      next = { error: { message: tr("We couldn't read that file.") } };
    }
    if (mine === picked.current) setFile(next);
  };

  const start = async () => {
    if (!file?.rows || abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setProgress({ done: 0, total: file.rows.length });
    const total = file.rows.length;
    const outcome = await importRows(file.rows, onImport, {
      signal: controller.signal,
      onProgress: (done) => setProgress({ done, total }),
      onWait: setWaiting,
    });
    setResult(outcome);
    onImported();
  };

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={running}
      className="max-h-[92dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={titleId} className="text-title font-extrabold">
          {t('Import CSV')}
        </h2>
        {!running && (
          <IconButton label={t('Close')} icon={<X className="h-5 w-5" />} onClick={onClose} />
        )}
      </div>

      {result ? (
        <div className="mt-3">
          <p role="status" className="font-semibold">
            {t('Added and confirmed: {count}', { count: result.added })}
          </p>
          {result.failed.length > 0 && (
            <>
              <h3 className="mt-3 font-bold">
                {t('Rows to check: {count}', { count: result.failed.length })}
              </h3>
              <Rows rows={refusals(result.failed, t)} />
            </>
          )}
          {file?.rows && file.bad.length > 0 && (
            <>
              <h3 className="mt-3 font-bold">
                {t('Rows left out of the file: {count}', { count: file.bad.length })}
              </h3>
              <Rows rows={refusals(file.bad, t)} />
            </>
          )}
          <Button className="mt-4" size="lg" fullWidth onClick={onClose}>
            {t('Done')}
          </Button>
        </div>
      ) : progress ? (
        <div className="mt-3">
          <p role="status" className="font-semibold">
            {t('Adding items: {done} of {total}', progress)}
          </p>
          <progress
            className="mt-2 w-full accent-brand-600"
            aria-label={t('Import CSV')}
            value={progress.done}
            max={progress.total}
          />
          {waiting && (
            <p className="mt-2 text-sm text-muted">
              {t('Waiting a moment: the server limits how fast items can be added.')}
            </p>
          )}
          <Button
            variant="secondary"
            className="mt-4"
            fullWidth
            onClick={() => abort.current?.abort()}
          >
            {t('Stop')}
          </Button>
        </div>
      ) : (
        <div className="mt-3">
          <p className="text-sm text-muted">
            {t(
              'One item per row, under a header row. name and price are needed. Prices are whole rupees.',
            )}
          </p>
          <p className="mt-1 text-caption break-words text-muted">{CSV_COLUMNS.join(', ')}</p>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="csv-file"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (chosen) void choose(chosen);
            }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              wrap
              iconLeft={<FileUp className="h-4 w-4" aria-hidden />}
              onClick={() => fileInput.current?.click()}
              data-autofocus
            >
              {t('Choose file')}
            </Button>
            <Button
              variant="ghost"
              wrap
              iconLeft={<Download className="h-4 w-4" aria-hidden />}
              onClick={downloadTemplate}
            >
              {t('Download template')}
            </Button>
          </div>
          {file?.error && (
            <p role="alert" className="mt-3 text-sm font-medium text-brand-700">
              {t(file.error.message, file.error.vars)}
            </p>
          )}
          {file?.rows && (
            <>
              <p role="status" className="mt-4 font-semibold">
                {t('Ready to add: {count}', { count: file.rows.length })}
              </p>
              {file.bad.length > 0 && (
                <>
                  <h3 className="mt-2 font-bold">
                    {t('Rows with a problem: {count}', { count: file.bad.length })}
                  </h3>
                  <Rows rows={refusals(file.bad, t)} />
                </>
              )}
              {file.rows.length > 0 && (
                <Rows
                  rows={file.rows.map((row) => ({ ...row, detail: parsed(row, t) }))}
                  aria-label={t('Items to add')}
                  tabIndex={0}
                  className="max-h-[40dvh] overflow-y-auto rounded-control border border-line px-3"
                />
              )}
              {file.rows.length > 0 && (
                <Button className="mt-4" size="lg" fullWidth onClick={() => void start()}>
                  {t('Add these items')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
