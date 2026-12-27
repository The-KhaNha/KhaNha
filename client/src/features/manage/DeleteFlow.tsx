import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Input } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { errorText } from '../../lib/errorText';
import { tr, useT } from '../../lib/i18n';
import { ApiError } from '../../services/api';
import { sendEmailCode, verifyAuthenticatorCode } from '../../services/auth';
import type { ArchiveConfirmation } from '../../services/manageStores';

/** The second step the server asked for: an emailed code (400 on `code`), or the authenticator's (MFA_REQUIRED). */
type Step = 'name' | 'email' | 'authenticator';

const isApiError = (err: unknown, code: string): err is ApiError =>
  err instanceof ApiError && err.code === code;

export interface DeleteFlowProps {
  /** A branch (Manage → Profile) or the whole chain (My brands). */
  kind: 'branch' | 'chain';
  /** What the person types to confirm: the branch's or the chain's name. */
  name: string;
  /** The account's own address, where "Email me a code" sends the code. */
  email: string;
  /** Sends the delete: rejects with the server's answer, which picks the next step. */
  archive: (body: ArchiveConfirmation) => Promise<unknown>;
  /** The delete landed (or had already). */
  onDone: () => void;
  /** Keep, Escape or the backdrop. */
  onCancel: () => void;
}

/**
 * Deleting a branch or a chain: the typed name (ConfirmSheet), then the second step the server asks for, then the
 * delete. The server decides every step: the first try carries the name alone, and a 400 on `code` asks for an emailed
 * code, MFA_REQUIRED for the authenticator's (which upgrades the sign-in, then the delete is sent again). Open orders
 * (ORDERS_OPEN) come back with their count, shown wherever the person is. Mount it only while it is open.
 */
export function DeleteFlow({ kind, name, email, archive, onDone, onCancel }: DeleteFlowProps) {
  const t = useT();
  const titleId = useId();
  const textId = useId();
  const [step, setStep] = useState<Step>('name');
  const [busy, setBusy] = useState(false);
  // Kept as it came and described where it is drawn, so a language switch reaches it.
  const [failure, setFailure] = useState<unknown>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const confirmLabel = kind === 'branch' ? t('Delete branch') : t('Delete chain');
  // Back closes the flow even while it is busy (a sheet's lock covers its buttons, Escape and the backdrop): an
  // authenticator check that ends after that must not go on to delete.
  const live = useRef(true);
  // Set in the setup too: StrictMode runs setup, cleanup, setup, and a flag left false would stop every delete.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function send(body: ArchiveConfirmation) {
    setBusy(true);
    setFailure(null);
    setCodeError(undefined);
    try {
      await archive(body);
      // The owner unmounts this on done: nothing more to set.
      return onDone();
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR') && err.details?.field === 'code') {
        if (step === 'email') setCodeError(tr('Enter the 6-digit code.'));
        setStep('email');
      } else if (isApiError(err, 'MFA_REQUIRED')) setStep('authenticator');
      else if (isApiError(err, 'CODE_INVALID'))
        setCodeError(tr('That code is wrong or has expired.'));
      else setFailure(err);
    }
    setBusy(false);
  }

  async function emailMe() {
    setSending(true);
    setFailure(null);
    try {
      await sendEmailCode(email);
      setSent(true);
    } catch (err) {
      setFailure(err);
    } finally {
      setSending(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    // Apps and mail show the code as "123 456": spaces are not part of it.
    const digits = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) return setCodeError(tr('Enter the 6-digit code.'));
    if (step === 'email') return send({ confirmName: name, code: digits });
    setBusy(true);
    setFailure(null);
    setCodeError(undefined);
    try {
      await verifyAuthenticatorCode(digits);
    } catch (err) {
      if (isApiError(err, 'CODE_INVALID')) setCodeError(tr('That code is wrong or has expired.'));
      else setFailure(err);
      return setBusy(false);
    }
    if (!live.current) return;
    await send({ confirmName: name });
  }

  const failureText =
    failure === null
      ? null
      : isApiError(failure, 'ORDERS_OPEN')
        ? t('Open orders or refunds here: {count}. Finish them, then try again.', {
            count: failure.details?.count ?? 0,
          })
        : t(errorText(failure));
  const alert = failureText && (
    <div
      role="alert"
      className="mt-4 flex items-start gap-2.5 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700"
    >
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span className="wrap-anywhere">{failureText}</span>
    </div>
  );

  if (step === 'name')
    return (
      <ConfirmSheet
        title={kind === 'branch' ? t('Delete this branch?') : t('Delete this chain?')}
        text={
          kind === 'branch'
            ? t(
                'Customers can no longer find or order from {name}, and its team loses access. Order and payment records are kept. This cannot be undone.',
                { name },
              )
            : t(
                'The chain {name} and its brand template close for good. Order and payment records are kept. This cannot be undone.',
                { name },
              )
        }
        confirmLabel={confirmLabel}
        confirmWord={name}
        busy={busy}
        onConfirm={() => void send({ confirmName: name })}
        onCancel={onCancel}
      >
        {alert}
      </ConfirmSheet>
    );

  return (
    <Sheet
      labelledBy={titleId}
      describedBy={textId}
      onClose={onCancel}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto overscroll-contain"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        {step === 'email' ? t('Confirm with a code') : t('Enter your authenticator code')}
      </h2>
      <p
        id={textId}
        className="mt-2 wrap-anywhere text-body leading-relaxed text-muted"
        aria-live="polite"
      >
        {step === 'authenticator'
          ? t('Open your authenticator app and enter the 6-digit code for this account.')
          : sent
            ? t('We sent a 6-digit code to {email}. It can take a minute to arrive.', { email })
            : t('We’ll email a 6-digit code to {email}.', { email })}
      </p>
      <form onSubmit={submitCode} noValidate className="mt-4 space-y-4">
        {step === 'email' && (
          <Button
            variant="secondary"
            fullWidth
            loading={sending}
            disabled={busy}
            onClick={() => void emailMe()}
          >
            {sent ? t('Send a new code') : t('Email me a code')}
          </Button>
        )}
        <Input
          data-autofocus
          label={t('Code')}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setCodeError(undefined);
          }}
          error={codeError && t(codeError)}
          disabled={busy}
        />
        {alert}
        {/* Keep first, as ConfirmSheet's name step has it: the safe choice is the nearer one. */}
        <div className="space-y-2 pb-2">
          <Button
            size="lg"
            fullWidth
            variant="secondary"
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : onCancel}
          >
            {t('Keep')}
          </Button>
          <Button type="submit" size="lg" fullWidth variant="danger" loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
