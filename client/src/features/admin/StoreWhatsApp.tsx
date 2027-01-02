import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { Select } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import { Switch } from '../../components/Switch';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { fetchStoreWhatsApp, setStoreWhatsApp } from '../../services/whatsapp';
import type { StoreWhatsApp as StoreWhatsAppRow } from '../../types/api';
import { useMfaRecheck } from './adminGate';
import { adminHref } from './adminRules';
import { sortStores, whatsAppTone } from './adminStatus';

const STATUS_OPTIONS = [
  { value: 'OFF', label: 'Off' },
  { value: 'PENDING', label: 'Waiting for Meta' },
  { value: 'LIVE', label: 'Live' },
];
const statusLabel = (status: StoreWhatsAppRow['status']) =>
  STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status;

/**
 * `/admin/whatsapp` (P7-B.3a): each store's WhatsApp number. An admin types in the phone number id and the
 * number Meta approved for the café, then sets it Live; customers see "Get updates on WhatsApp" only after that.
 */
export function StoreWhatsApp({ monthlyCap }: { monthlyCap?: number }) {
  const { data, isLoading, error, reload, mutate } = useResource(fetchStoreWhatsApp, {
    key: 'admin:store-whatsapp',
  });
  useMfaRecheck(error);
  const [editing, setEditing] = useState<string | null>(null);
  // A save that failed after Android Back had already closed its sheet, by store id: shown on that row.
  const [unsaved, setUnsaved] = useState<Record<string, string>>({});
  const forget = (storeId: string) => setUnsaved(({ [storeId]: _, ...rest }) => rest);
  // Saves are numbered so that a late failure never outlives a newer save that succeeded.
  const attempts = useRef(0);
  const lastSaved = useRef<Record<string, number>>({});

  if (error?.code === 'MFA_REQUIRED') return null;
  const edited = data?.find((store) => store.storeId === editing);

  return (
    <section aria-label="WhatsApp numbers" className="space-y-4">
      <p className="text-sm text-muted">
        Each café messages its customers from its own number in the platform&rsquo;s Meta business
        account. Enter the number once Meta approves it, then set it live.
      </p>
      {monthlyCap !== undefined && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <span>
            Up to {monthlyCap} WhatsApp order updates a month, all cafés together
            {monthlyCap === 0 && ' (none are sent)'}.
          </span>
          <Link
            to={`${adminHref('settings')}/whatsapp`}
            className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline"
          >
            Change the cap
          </Link>
        </p>
      )}
      {isLoading ? (
        <Card as="section" padding="lg" aria-busy aria-label="Loading WhatsApp numbers">
          <Skeleton className="h-11 w-full rounded-control" />
        </Card>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="WhatsApp numbers didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.length === 0 ? (
        <EmptyState
          icon={MessageCircle}
          tone="neutral"
          title="No stores yet"
          description="A store's WhatsApp number is set here once it exists."
        />
      ) : (
        <ul className="space-y-3">
          {sortStores(data).map((store) => (
            <li key={store.storeId}>
              <Card padding="lg">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1 wrap-anywhere">
                    <h2 className="font-bold">
                      {store.storeName} <span className="text-muted">· {store.brandName}</span>
                    </h2>
                    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                      <Pill tone={whatsAppTone(store.status)}>{statusLabel(store.status)}</Pill>
                      {store.number && <span className="tabular-nums">+{store.number}</span>}
                      {store.shared && <Pill tone="slate">KhaNha number</Pill>}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    aria-label={`Edit WhatsApp for ${store.storeName}`}
                    onClick={() => {
                      forget(store.storeId);
                      setEditing(store.storeId);
                    }}
                  >
                    Edit
                  </Button>
                </div>
                {unsaved[store.storeId] && (
                  <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
                    Not saved: {unsaved[store.storeId]}
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {edited && (
        <NumberSheet
          key={edited.storeId}
          store={edited}
          nextAttempt={() => ++attempts.current}
          onSaved={(saved, attempt) => {
            // An older save can answer last: its values are stale, and the marker only moves forward.
            if (attempt < (lastSaved.current[saved.storeId] ?? 0)) return;
            lastSaved.current[saved.storeId] = attempt;
            mutate((rows) => rows.map((r) => (r.storeId === saved.storeId ? saved : r)));
            forget(saved.storeId);
          }}
          onLostFailure={(text, attempt) => {
            if ((lastSaved.current[edited.storeId] ?? 0) > attempt) return;
            setUnsaved((all) => ({ ...all, [edited.storeId]: text }));
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function NumberSheet({
  store,
  nextAttempt,
  onSaved,
  onLostFailure,
  onCancel,
}: {
  store: StoreWhatsAppRow;
  nextAttempt: () => number;
  onSaved: (saved: StoreWhatsAppRow, attempt: number) => void;
  onLostFailure: (text: string, attempt: number) => void;
  onCancel: () => void;
}) {
  const [phoneNumberId, setPhoneNumberId] = useState(store.phoneNumberId ?? '');
  const [number, setNumber] = useState(store.number ?? '');
  const [status, setStatus] = useState(store.status);
  const [shared, setShared] = useState(store.shared);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ field?: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Back closes a sheet even while it is locked (its history entry is already gone), so a save can outlive it.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    // Going live shows customers the button and spends the cap, so it is asked first.
    if (status === 'LIVE' && store.status !== 'LIVE') setConfirming(true);
    else void save();
  }

  async function save() {
    setConfirming(false);
    setSaving(true);
    setFailure(null);
    const attempt = nextAttempt();
    try {
      const saved = await setStoreWhatsApp(store.storeId, {
        phoneNumberId: phoneNumberId.trim() || null,
        number: number.trim() || null,
        status,
        shared,
      });
      onSaved(saved, attempt);
      // Only the sheet that saved closes itself: after Back, a newer one may be open with a draft.
      if (mounted.current) onCancel();
    } catch (err) {
      if (!mounted.current) return onLostFailure(errorText(err), attempt);
      const field = (err as { details?: { field?: unknown } }).details?.field;
      setFailure({ field: typeof field === 'string' ? field : undefined, text: errorText(err) });
      setSaving(false);
    }
  }

  const fieldError = (name: string) => (failure?.field === name ? failure.text : undefined);
  return (
    <Sheet
      labelledBy="whatsapp-edit-title"
      onClose={onCancel}
      locked={saving}
      className="max-h-[90dvh] overflow-y-auto overscroll-contain"
    >
      <form onSubmit={submit} className="space-y-3 pb-2" aria-label={store.storeName}>
        <h2 id="whatsapp-edit-title" className="wrap-anywhere text-title font-extrabold">
          {store.storeName}
        </h2>
        <Input
          label="Phone number id"
          hint="The id Meta shows for the number (digits)"
          inputMode="numeric"
          value={phoneNumberId}
          onChange={(e) => setPhoneNumberId(e.target.value)}
          error={fieldError('phoneNumberId')}
        />
        <Input
          label="WhatsApp number"
          hint="With the country code, e.g. +91 98765 43210"
          inputMode="tel"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          error={fieldError('number')}
        />
        <Select
          label="State"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(value) => setStatus(value as StoreWhatsAppRow['status'])}
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm">
            <span className="block font-semibold">On the KhaNha number</span>
            <span className="text-muted">
              Customers reach this café through KhaNha&rsquo;s shared WhatsApp while it has no live
              number of its own.
            </span>
          </p>
          <Switch
            checked={shared}
            onChange={setShared}
            disabled={saving}
            label="On the KhaNha number"
          />
        </div>
        {failure && failure.field !== 'phoneNumberId' && failure.field !== 'number' && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {failure.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={saving}>
            Save
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
      {confirming && (
        <ConfirmSheet
          title="Go live?"
          text="Customers will see Get updates on WhatsApp, and each message counts against the monthly cap."
          confirmLabel="Go live"
          tone="primary"
          cancelLabel="Not yet"
          onConfirm={() => void save()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </Sheet>
  );
}
