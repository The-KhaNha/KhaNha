import { useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ErrorState } from '../components/ErrorState';
import { Input } from '../components/Input';
import { Skeleton } from '../components/Skeleton';
import { useConfig } from '../features/config/useConfig';
import {
  EDITABLE_STAGES,
  TEMPLATES,
  draftIsValid,
  draftProblems,
  draftRules,
  isRepresentable,
  policyBody,
  summarise,
  templateRules,
  toPolicyDraft,
  type EditableStage,
  type PolicyDraft,
  type PolicyTemplate,
} from '../features/policy/policyRules';
import { useStoreByRef } from '../features/stores/useStores';
import { errorText } from '../lib/errorText';
import { tr, useT } from '../lib/i18n';
import { useLeaveWarning } from '../lib/useLeaveWarning';
import { dropPersisted } from '../lib/useResource';
import { setCancellationPolicy } from '../services/manage';
import type { CancellationPolicy } from '../types/api';

const STAGE_TITLES: Record<EditableStage, string> = {
  PLACED: tr('Placed (before the café starts)'),
  PREPARING: tr('Preparing'),
};

/**
 * `/staff/:slug/manage/policy`: what a customer gets back when they cancel. Read from the public store (the managed
 * payload has no policy), so a store that is not published yet shows the retry state.
 */
export function ManagePolicyTab({ store }: { store: { id: string; slug: string } }) {
  const t = useT();
  const { store: pub, isLoading, error, retry, mutate } = useStoreByRef(store.slug);
  if (isLoading && !pub)
    return (
      <Card
        as="section"
        padding="lg"
        className="mt-4"
        aria-busy
        aria-label={t('Loading the policy')}
      >
        <Skeleton className="h-11 w-full rounded-control" />
      </Card>
    );
  if (!pub)
    return (
      <ErrorState
        compact
        unreachable={error?.isUnreachable}
        title={t("The policy didn't load")}
        message={error?.message}
        onRetry={retry}
      />
    );
  return (
    <>
      {/* A cached copy stands in while the refresh fails: say so, the form may be out of date. */}
      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-control bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700"
        >
          <span>{t("Couldn't refresh the policy. This may be out of date.")}</span>
          <Button type="button" variant="secondary" onClick={retry}>
            {t('Retry')}
          </Button>
        </div>
      )}
      <PolicyForm
        storeId={store.id}
        slug={store.slug}
        policy={pub.cancellationPolicy}
        onSaved={(next) => mutate((s) => (s ? { ...s, cancellationPolicy: next } : s))}
      />
    </>
  );
}

function PolicyForm({
  storeId,
  slug,
  policy,
  onSaved,
}: {
  storeId: string;
  slug: string;
  policy: CancellationPolicy;
  onSaved: (next: CancellationPolicy) => void;
}) {
  const t = useT();
  const { limits, legal } = useConfig();
  // Absent means no fee is possible: every cancel refunds in full and the percentage is not asked.
  const maxFee = limits.maxCancellationFeePercent;
  const standardCancelMinutes = legal.standardCancelMinutes;
  // Only what the person changed is held here; everything else follows the latest loaded policy, so a refresh (the
  // persisted copy first, the fresh one after) reaches an untouched form and "dirty" compares to the newest baseline.
  const [edits, setEdits] = useState<{ template?: PolicyTemplate; draft?: PolicyDraft }>({});
  const template = edits.template ?? policy.template;
  const draft = edits.draft ?? toPolicyDraft(policy.rules);
  // A custom policy the form cannot show stays read-only until the person chooses to replace it.
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const custom = template === 'CUSTOM';
  const problems = draftProblems(draft, maxFee, t);
  const valid = !custom || draftIsValid(draft, maxFee, t);
  const loadedDraft = JSON.stringify(toPolicyDraft(policy.rules));
  const dirty =
    replacing || template !== policy.template || (custom && JSON.stringify(draft) !== loadedDraft);
  useLeaveWarning(dirty);

  function edit(change: () => void) {
    setSaved(false);
    setSaveError(null);
    change();
  }
  const setStage = (stage: EditableStage, patch: Partial<PolicyDraft[EditableStage]>) =>
    edit(() =>
      setEdits((e) => {
        const d = e.draft ?? toPolicyDraft(policy.rules);
        // An edit to a custom field is a choice of CUSTOM: a refreshed policy of another template must not hide it.
        return { template: 'CUSTOM', draft: { ...d, [stage]: { ...d[stage], ...patch } } };
      }),
    );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const next = await setCancellationPolicy(storeId, policyBody(template, draft, maxFee));
      // The saved public copy too, or this browser shows the old policy until it refreshes.
      dropPersisted(`store:${slug}`);
      dropPersisted(`store:${storeId}`);
      onSaved(next);
      setEdits({});
      setReplacing(false);
      setSaved(true);
    } catch (err) {
      setSaveError(errorText(err, tr('Something went wrong.')));
    } finally {
      setSaving(false);
    }
  }

  const radio = (key: PolicyTemplate, label: string, sentence: string | null) => (
    <label key={key} className="flex min-h-11 items-start gap-3 py-2 text-body">
      <input
        type="radio"
        name="policyTemplate"
        className="mt-0.5 h-5 w-5 accent-brand-500"
        checked={template === key}
        disabled={saving}
        onChange={() => edit(() => setEdits((e) => ({ ...e, template: key })))}
      />
      <span>
        <span className="font-bold">{label}</span>
        {sentence && <span className="block text-caption text-muted">{sentence}</span>}
      </span>
    </label>
  );

  if (policy.template === 'CUSTOM' && !isRepresentable(policy.rules) && !replacing)
    return (
      <Card as="section" padding="lg" className="mt-4 space-y-4">
        <p className="text-caption text-muted">
          {t("This policy has rules the editor can't show.")}
        </p>
        <p role="status" className="rounded-control bg-brand-50 px-3 py-2 text-sm font-semibold">
          <span className="block text-caption font-bold text-muted">{t('Customers read')}</span>
          {policy.summary}
        </p>
        <Button type="button" variant="secondary" onClick={() => setReplacing(true)}>
          {t('Replace with a simpler policy')}
        </Button>
      </Card>
    );

  return (
    <Card as="section" padding="lg" className="mt-4">
      <form onSubmit={submit} noValidate className="space-y-5">
        <p className="text-caption text-muted">
          {t(
            'Before the café accepts an order, the customer always gets everything back. Once it is ready, they cannot cancel.',
          )}
        </p>
        <div role="radiogroup" aria-label={t('Cancellation policy')}>
          {TEMPLATES.map((tpl) =>
            radio(tpl.key, t(tpl.label), summarise(templateRules(tpl.key, standardCancelMinutes))),
          )}
          {radio('CUSTOM', t('Custom'), t('Set the rules for each stage yourself.'))}
        </div>
        {custom && (
          <div className="space-y-5 border-t border-line/70 pt-4">
            {EDITABLE_STAGES.map((stage) => {
              const d = draft[stage];
              const p = problems[stage];
              return (
                <fieldset key={stage} className="space-y-3">
                  <legend className="text-sm font-extrabold text-ink">
                    {t(STAGE_TITLES[stage])}
                  </legend>
                  <label className="flex min-h-11 items-center gap-3 text-body">
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-brand-500"
                      checked={d.mayCancel}
                      disabled={saving}
                      onChange={(e) => setStage(stage, { mayCancel: e.target.checked })}
                    />
                    {t('The customer may cancel')}
                  </label>
                  {d.mayCancel && (
                    <>
                      <Input
                        label={t('Free window (minutes after paying)')}
                        hint={t('Empty: until the stage ends.')}
                        hintPlacement="below"
                        inputMode="numeric"
                        value={d.window}
                        disabled={saving}
                        error={p.window}
                        onChange={(e) => setStage(stage, { window: e.target.value })}
                      />
                      {maxFee > 0 && (
                        <Input
                          label={t('Refund (%)')}
                          hint={t('At least {floor}%.', { floor: 100 - maxFee })}
                          hintPlacement="below"
                          inputMode="numeric"
                          value={d.percent}
                          disabled={saving}
                          error={p.percent}
                          onChange={(e) => setStage(stage, { percent: e.target.value })}
                        />
                      )}
                      {p.order && (
                        <p role="alert" className="text-sm font-semibold text-brand-700">
                          {p.order}
                        </p>
                      )}
                    </>
                  )}
                </fieldset>
              );
            })}
            {valid && (
              <p
                role="status"
                className="rounded-control bg-brand-50 px-3 py-2 text-sm font-semibold"
              >
                <span className="block text-caption font-bold text-muted">
                  {t('Customers will read')}
                </span>
                {summarise(draftRules(draft, maxFee))}
              </p>
            )}
          </div>
        )}
        {saveError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(saveError)}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-4">
          <p role="status" className="text-caption font-semibold text-success-700">
            {saved ? t('Saved') : ''}
          </p>
          <Button type="submit" loading={saving} disabled={!valid || !dirty}>
            {t('Save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
