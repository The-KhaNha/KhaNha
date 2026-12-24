import { useState, type FormEvent } from 'react';
import { Check, Users } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Select } from '../../components/Select';
import { Skeleton } from '../../components/Skeleton';
import { useResource } from '../../lib/useResource';
import { ApiError } from '../../services/api';
import { assignStagingTeam, fetchStagingTeam } from '../../services/admin';
import type { StagingTeamAssignment } from '../../types/api';
import { currentSessionEpoch, useAuthStore } from '../auth/authStore';
import { useMfaRecheck } from './adminGate';

const ROLE_OPTIONS = [
  { value: 'OWNER', label: 'Owner (of the brand)' },
  { value: 'MANAGER', label: 'Manager' },
  { value: 'STAFF', label: 'Staff' },
];

/**
 * Staging test tooling on `/admin`: put any account (admins listed first) on any store's team at once, no invite. The
 * API has no such route in production and answers 404 there, so this section renders nothing.
 */
export function StagingTeam({ onOwnerChanged }: { onOwnerChanged: () => void }) {
  // Not persisted: it holds every account's email.
  const { data, isLoading, error, reload } = useResource(fetchStagingTeam, {
    key: 'admin:staging-team',
  });
  useMfaRecheck(error);
  const myId = useAuthStore((s) => s.user?.id);
  const [userId, setUserId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [role, setRole] = useState<StagingTeamAssignment['role']>('STAFF');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  if (error?.code === 'NOT_FOUND' || error?.code === 'MFA_REQUIRED') return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!userId || !storeId || busy) return;
    setBusy(true);
    setResult(null);
    const epoch = currentSessionEpoch();
    try {
      await assignStagingTeam({ userId, storeId, role });
      if (role === 'OWNER') onOwnerChanged();
      const person = data?.people.find((p) => p.id === userId)?.name;
      const store = data?.stores.find((s) => s.id === storeId)?.name;
      setResult({ ok: true, text: `${person} is now ${role.toLowerCase()} at ${store}.` });
      // Their own standing may have changed (assigned themselves, or replaced as a brand's owner): reload the profile so
      // the staff shell offers exactly the stores the server allows.
      if (userId === myId || role === 'OWNER') void useAuthStore.getState().refreshProfile(epoch);
    } catch (err) {
      setResult({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Something went wrong.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Team access (staging)" className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold">Team access (staging)</h2>
        <p className="mt-1 text-sm text-muted">
          Make anyone, admins included, a store's owner, manager or staff. No invite. Not available
          in production.
        </p>
      </div>
      {isLoading ? (
        <Card as="section" padding="lg" aria-busy aria-label="Loading accounts and stores">
          <Skeleton className="h-11 w-full rounded-control" />
        </Card>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="Accounts and stores didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.people.length === 0 || data.stores.length === 0 ? (
        <EmptyState
          icon={Users}
          tone="neutral"
          title={data.stores.length === 0 ? 'No stores to assign to' : 'No accounts to assign'}
          description={
            data.stores.length === 0
              ? "A restaurant's store shows here once its owner has added it."
              : 'Register an account first.'
          }
        />
      ) : (
        <Card as="section" padding="lg">
          <form onSubmit={submit} noValidate className="space-y-4">
            <Select
              label="Person"
              placeholder="Choose a person"
              value={userId}
              onChange={setUserId}
              options={data.people.map((p) => ({
                value: p.id,
                label: `${p.name} · ${p.email}`,
                group: p.role === 'ADMIN' ? 'Admins' : 'Everyone else',
              }))}
            />
            <Select
              label="Store"
              placeholder="Choose a store"
              value={storeId}
              onChange={setStoreId}
              options={data.stores.map((s) => ({ value: s.id, label: s.name, group: s.brandName }))}
            />
            <Select
              label="Role"
              value={role}
              onChange={(next) => setRole(next as StagingTeamAssignment['role'])}
              options={ROLE_OPTIONS}
            />
            {result && (
              <p
                role={result.ok ? 'status' : 'alert'}
                className={
                  result.ok
                    ? 'inline-flex items-center gap-1.5 text-sm font-semibold text-success-700'
                    : 'text-sm font-semibold text-brand-700'
                }
              >
                {result.ok && <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />}
                {result.text}
              </p>
            )}
            <Button type="submit" fullWidth loading={busy} disabled={!userId || !storeId}>
              Assign
            </Button>
          </form>
        </Card>
      )}
    </section>
  );
}
