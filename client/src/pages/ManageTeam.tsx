import { useState, type FormEvent } from 'react';
import { UsersRound } from 'lucide-react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Select } from '../components/Select';
import { Input } from '../components/Input';
import { InviteLink } from '../components/InviteLink';
import { Skeleton } from '../components/Skeleton';
import { TimeText } from '../components/TimeText';
import { canManageManagers, canRemoveMember } from '../features/manage/manageRules';
import { validateEmail } from '../features/auth/validation';
import { useTeam } from '../features/manage/useManage';
import { useAuthStore } from '../features/auth/authStore';
import { absoluteHref } from '../lib/hosts';
import { useT } from '../lib/i18n';
import { runtimeEnv } from '../lib/runtimeEnv';
import { ApiError } from '../services/api';
import { createInvite, removeMember, revokeInvite } from '../services/manage';
import type { StoreRole, StoreSummary, User } from '../types/api';

type Pending = { kind: 'revoke' | 'remove'; id: string; label: string; self?: boolean } | null;

/** `/manage/:storeSlug/team`: members, open invites, and inviting by email. */
export function ManageTeamTab({
  store,
  user,
}: {
  store: Pick<StoreSummary, 'id' | 'brand'>;
  user: User;
}) {
  const t = useT();
  const { data, isLoading, error, reload } = useTeam(store.id);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StoreRole>('STAFF');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The one-time token lives in this component's state only: never a store, localStorage or sessionStorage.
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const mayManageManagers = canManageManagers(user, store);

  async function invite(event: FormEvent) {
    event.preventDefault();
    const problem = validateEmail(email, t);
    if (problem) return setFormError(problem);
    setBusy(true);
    setFormError(null);
    try {
      const { token } = await createInvite(store.id, { email: email.trim(), role });
      setLink({
        email: email.trim(),
        url: `${absoluteHref('/join', window.location, runtimeEnv.hosts)}#${token}`,
      });
      setEmail('');
      reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? t(err.message) : t('Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setActionError(null);
    try {
      await (pending.kind === 'revoke' ? revokeInvite : removeMember)(store.id, pending.id);
      setPending(null);
      reload();
      // Leaving the team: the account's own memberships change, so /manage must stop offering this store.
      if (pending.self) void useAuthStore.getState().hydrate();
    } catch (err) {
      setPending(null);
      setActionError(err instanceof ApiError ? t(err.message) : t('Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 pt-4">
      <Card as="section" padding="lg">
        <h2 className="text-lg font-extrabold">{t('Invite someone')}</h2>
        <form onSubmit={invite} noValidate className="mt-3 space-y-4">
          <Input
            label={t('Email')}
            type="email"
            autoComplete="off"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={formError ?? undefined}
          />
          <div>
            <span className="block text-sm font-semibold">{t('Role')}</span>
            <Select
              label={t('Role')}
              className="mt-1.5"
              value={role}
              onChange={(next) => setRole(next as StoreRole)}
              options={[
                { value: 'STAFF', label: t('Staff') },
                ...(mayManageManagers ? [{ value: 'MANAGER', label: t('Manager') }] : []),
              ]}
            />
          </div>
          <Button type="submit" fullWidth loading={busy && !pending}>
            {t('Create invite link')}
          </Button>
        </form>
        {link && (
          <InviteLink
            key={link.url}
            email={link.email}
            url={link.url}
            onDone={() => setLink(null)}
          />
        )}
      </Card>

      {actionError && (
        <p role="alert" className="text-sm font-semibold text-brand-700">
          {actionError}
        </p>
      )}

      {isLoading ? (
        <Card as="section" padding="lg" aria-busy aria-label={t('Loading the team')}>
          <Skeleton className="h-11 w-full rounded-control" />
        </Card>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title={t("The team didn't load")}
          message={error?.message}
          onRetry={reload}
        />
      ) : (
        <>
          <Card as="section" padding="lg">
            <h2 className="text-lg font-extrabold">{t('Team')}</h2>
            {data.members.length === 0 ? (
              <EmptyState
                icon={UsersRound}
                tone="neutral"
                title={t('No one yet')}
                description={t('Invite someone above.')}
              />
            ) : (
              <ul className="mt-2 divide-y divide-line/70">
                {data.members.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="wrap-anywhere font-semibold">{m.name}</p>
                      <p className="wrap-anywhere text-caption text-muted">
                        {m.email} · {m.role === 'MANAGER' ? t('Manager') : t('Staff')}
                      </p>
                    </div>
                    {canRemoveMember(user, store, m) && (
                      <Button
                        variant="ghost-danger"
                        aria-label={t('Remove {name}', { name: m.name })}
                        onClick={() =>
                          setPending({
                            kind: 'remove',
                            id: m.id,
                            label: m.name,
                            self: m.userId === user.id,
                          })
                        }
                      >
                        {t('Remove')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {data.invites.length > 0 && (
            <Card as="section" padding="lg">
              <h2 className="text-lg font-extrabold">{t('Open invites')}</h2>
              <ul className="mt-2 divide-y divide-line/70">
                {data.invites.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="wrap-anywhere font-semibold">{i.email}</p>
                      <p className="text-caption text-muted">
                        {i.role === 'MANAGER' ? t('Manager') : t('Staff')} · {t('expires')}{' '}
                        <TimeText iso={i.expiresAt} withDay />
                      </p>
                    </div>
                    {(i.role === 'STAFF' || mayManageManagers) && (
                      <Button
                        variant="ghost-danger"
                        aria-label={t('Revoke invite for {email}', { email: i.email })}
                        onClick={() => setPending({ kind: 'revoke', id: i.id, label: i.email })}
                      >
                        {t('Revoke')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {pending && (
        <ConfirmSheet
          title={pending.kind === 'remove' ? t('Remove from the team?') : t('Revoke this invite?')}
          text={
            pending.kind === 'remove'
              ? t('{name} loses access to this store at once.', { name: pending.label })
              : t('The link sent to {email} stops working.', { email: pending.label })
          }
          confirmLabel={pending.kind === 'remove' ? t('Remove') : t('Revoke')}
          busy={busy}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
