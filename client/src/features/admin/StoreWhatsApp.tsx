import { useState, type FormEvent } from 'react';
import { MessageCircle } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { fetchStoreWhatsApp, setStoreWhatsApp } from '../../services/whatsapp';
import type { StoreWhatsApp as StoreWhatsAppRow } from '../../types/api';
import { useMfaRecheck } from './adminGate';

const STATUS_OPTIONS = [
  { value: 'OFF', label: 'Off' },
  { value: 'PENDING', label: 'Waiting for Meta' },
  { value: 'LIVE', label: 'Live' },
];
const statusLabel = (status: StoreWhatsAppRow['status']) =>
  STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status;

/**
 * `/admin`, under Restaurants (P7-B.3a): each store's WhatsApp number. An admin types in the phone number id and the
 * number Meta approved for the café, then sets it Live; customers see "Get updates on WhatsApp" only after that.
 */
export function StoreWhatsApp() {
  const { data, isLoading, error, reload, mutate } = useResource(fetchStoreWhatsApp, {
    key: 'admin:store-whatsapp',
  });
  useMfaRecheck(error);
  const [editing, setEditing] = useState<string | null>(null);

  if (error?.code === 'MFA_REQUIRED') return null;

  return (
    <section aria-label="WhatsApp numbers" className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold">WhatsApp numbers</h2>
        <p className="mt-1 text-sm text-muted">
          Each café messages its customers from its own number in the platform&rsquo;s Meta business
          account. Enter the number once Meta approves it, then set it live.
        </p>
      </div>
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
        <Card as="section" padding="lg">
          <ul className="divide-y divide-line/70">
            {data.map((store) => (
              <li key={store.storeId} className="py-4 first:pt-0 last:pb-0">
                {editing === store.storeId ? (
                  <NumberForm
                    store={store}
                    onSaved={(saved) => {
                      mutate((rows) => rows.map((r) => (r.storeId === saved.storeId ? saved : r)));
                      setEditing((open) => (open === saved.storeId ? null : open));
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 wrap-anywhere">
                      <h3 className="font-bold">
                        {store.storeName} <span className="text-muted">· {store.brandName}</span>
                      </h3>
                      <p className="text-sm text-muted">
                        {statusLabel(store.status)}
                        {store.number && <span className="tabular-nums"> · +{store.number}</span>}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      aria-label={`Edit WhatsApp for ${store.storeName}`}
                      onClick={() => setEditing(store.storeId)}
                    >
                      Edit
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function NumberForm({
  store,
  onSaved,
  onCancel,
}: {
  store: StoreWhatsAppRow;
  onSaved: (saved: StoreWhatsAppRow) => void;
  onCancel: () => void;
}) {
  const [phoneNumberId, setPhoneNumberId] = useState(store.phoneNumberId ?? '');
  const [number, setNumber] = useState(store.number ?? '');
  const [status, setStatus] = useState(store.status);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ field?: string; text: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFailure(null);
    try {
      onSaved(
        await setStoreWhatsApp(store.storeId, {
          phoneNumberId: phoneNumberId.trim() || null,
          number: number.trim() || null,
          status,
        }),
      );
    } catch (err) {
      const field = (err as { details?: { field?: unknown } }).details?.field;
      setFailure({ field: typeof field === 'string' ? field : undefined, text: errorText(err) });
      setSaving(false);
    }
  }

  const fieldError = (name: string) => (failure?.field === name ? failure.text : undefined);
  return (
    <form onSubmit={(e) => void save(e)} className="space-y-3" aria-label={store.storeName}>
      <h3 className="font-bold">{store.storeName}</h3>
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
  );
}
