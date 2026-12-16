import {
  customRules,
  effectivePolicy,
  summarise,
  templateRules,
  validateRules,
  type PolicyRule,
  type PolicySnapshot,
  type PolicyTemplate,
} from '../domain/cancellation';
import type { SetCancellationPolicyInput } from '../schemas/cancellationPolicy.schema';
import type { RequestContext } from '../types/auth';
import { validationError } from '../utils/errors';
import type { StoreWithBrand } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { getSettings } from './settings.service';
import { getStore, invalidateStore } from './store.service';

/** The policy a store's customers are shown (domain/cancellation.ts effectivePolicy). */
export async function storePolicy(store: StoreWithBrand): Promise<PolicySnapshot> {
  const active = store.policies.find((p) => p.is_active);
  const settings = await getSettings();
  return effectivePolicy(
    // Written only by set_cancellation_policy, from rules this API validated; the table checks the template.
    active
      ? {
          version: active.version,
          template: active.template as PolicyTemplate,
          rules: active.rules as PolicyRule[],
        }
      : null,
    settings.max_cancellation_fee_percent,
    settings.standard_cancel_minutes,
  );
}

/**
 * Saves the store's next policy version and answers with the policy as customers now see it. A rule set the guardrails
 * refuse is a 400 naming every problem; saving the active policy again changes nothing.
 */
export async function setCancellationPolicy(
  storeId: string,
  input: SetCancellationPolicyInput,
  ctx: RequestContext,
): Promise<PolicySnapshot> {
  // A template on the same template is no change, though the site's free minutes may have moved since it was saved.
  const current = await getStore(storeId);
  const active = current.policies.find((p) => p.is_active);
  if (input.template !== 'CUSTOM' && active?.template === input.template)
    return storePolicy(current);

  const { max_cancellation_fee_percent: max, standard_cancel_minutes: standardMinutes } =
    await getSettings();
  const rules =
    input.template === 'CUSTOM'
      ? customRules(input.rules)
      : templateRules(input.template, standardMinutes);
  const problems = validateRules(rules, max);
  if (problems.length > 0)
    throw validationError(
      `This policy breaks the platform's rules: ${problems.join(', ')}. The fee may be at most ${max}%.`,
      'rules',
    );

  await supabaseAdmin
    .rpc('set_cancellation_policy', {
      p_store_id: storeId,
      p_template: input.template,
      p_rules: rules,
      p_summary: summarise(rules),
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  invalidateStore(storeId);
  return storePolicy(await getStore(storeId));
}
