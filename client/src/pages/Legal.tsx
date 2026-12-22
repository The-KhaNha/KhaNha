import { Card } from '../components/Card';
import { PoliciesLink } from '../components/PoliciesLink';
import { formatEffectiveDate, LEGAL_DOCUMENTS, type LegalName } from '../content/legal';
import type { LegalBlock } from '../content/legal/types';

/**
 * `/legal/terms` and `/legal/privacy` (P4 PR 01): a document from `content/legal/`, public on every host. Static text
 * bundled with the page, so no request, no loading state and nothing to retry; the title is the TopBar's `h1`.
 */
export function LegalPage({ name }: { name: LegalName }) {
  const doc = LEGAL_DOCUMENTS[name];
  return (
    <div className="space-y-4 pt-4">
      <Card as="section" padding="lg">
        <p className="text-caption">Effective from {formatEffectiveDate(doc.effectiveFrom)}</p>
        <div className="mt-2 space-y-2 text-body leading-relaxed text-muted">
          {doc.intro.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </Card>
      {doc.sections.map((s) => (
        <Card key={s.heading} as="section" padding="lg">
          <h2 className="text-lg font-extrabold leading-tight">{s.heading}</h2>
          <div className="mt-2 space-y-2 wrap-anywhere text-body leading-relaxed text-muted">
            {s.blocks.map((b, i) => (
              <Block key={i} block={b} />
            ))}
          </div>
        </Card>
      ))}
      <PoliciesLink current={name} />
    </div>
  );
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === 'string') return <p>{block}</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {block.list.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}
