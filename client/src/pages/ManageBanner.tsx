import { useState } from 'react';
import { ArrowDown, ArrowUp, Megaphone } from 'lucide-react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { IconButton } from '../components/IconButton';
import { Skeleton } from '../components/Skeleton';
import { StoreBanner } from '../components/StoreBanner';
import { Switch } from '../components/Switch';
import { TimeText } from '../components/TimeText';
import { BannerSlideForm } from '../features/manage/BannerSlideForm';
import {
  AUTO_SLIDES,
  SLIDE_KINDS,
  movedPositions,
  toPreviewSlides,
  type AutoSlide,
} from '../features/manage/bannerRules';
import { useStoreSettings } from '../features/manage/useManage';
import { errorText } from '../lib/errorText';
import { useT } from '../lib/i18n';
import { dropPersisted, useResource } from '../lib/useResource';
import {
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncements,
  updateAnnouncement,
} from '../services/announcements';
import { updateStoreSettings } from '../services/manage';
import { fetchManagedMenu } from '../services/manageMenu';
import type { StoreSummary } from '../types/api';

/**
 * `/staff/:storeSlug/manage/banner` (`announcements.manage`: OWNER and MANAGER): the slides the café posts, in the
 * banner's order, the automatic slides' switches, and a preview at phone width drawn by StoreBanner itself.
 */
export function ManageBannerTab({ store }: { store: Pick<StoreSummary, 'id' | 'slug'> }) {
  const t = useT();
  // Not persisted: the manager's own list, and a stale copy must never be what they edit.
  const slides = useResource(() => fetchAnnouncements(store.id), {
    key: `manage:banner:${store.id}`,
  });
  const menu = useResource(() => fetchManagedMenu(store.id), { key: `manage:menu:${store.id}` });
  const settings = useStoreSettings(store.id);
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // The public menu saved on this device shows the old banner until it refreshes: drop it with every change.
  const changed = () => {
    dropPersisted(`menu:${store.slug}`);
    dropPersisted(`menu:${store.id}`);
    slides.reload();
  };
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      setBusy(false);
      changed();
    }
  };

  const { data, error, reload } = slides;
  if (error && !data)
    return (
      <ErrorState
        compact
        title={t('Unable to load the banner.')}
        message={error.message}
        onRetry={reload}
        unreachable={error.isUnreachable}
      />
    );
  if (!data || !menu.data)
    return menu.error && !menu.data ? (
      <ErrorState
        compact
        title={t('Unable to load the menu.')}
        message={menu.error.message}
        onRetry={menu.reload}
        unreachable={menu.error.isUnreachable}
      />
    ) : (
      <div className="space-y-3 pt-4" aria-busy aria-label={t('Loading the banner')}>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );

  const items = menu.data.filter((item) => !item.archivedAt);
  if (open) {
    const saved = open.id ? (data.find((s) => s.id === open.id) ?? null) : null;
    return (
      <div className="pt-4">
        <BannerSlideForm
          // A new key per slide: the form starts from it, and never carries another's edits.
          key={open.id ?? 'new'}
          storeId={store.id}
          saved={saved}
          items={items}
          onSave={async (input) => {
            if (saved) await updateAnnouncement(store.id, saved.id, input);
            else await createAnnouncement(store.id, input);
            setOpen(null);
            changed();
          }}
          onDelete={
            saved
              ? async () => {
                  await deleteAnnouncement(store.id, saved.id);
                  setOpen(null);
                  changed();
                }
              : undefined
          }
          onCancel={() => setOpen(null)}
        />
      </div>
    );
  }

  const autoOff = settings.data?.bannerAutoOff ?? [];
  const switchAuto = (key: AutoSlide, on: boolean) => {
    const next = on ? autoOff.filter((k) => k !== key) : [...autoOff, key];
    void act(async () => {
      const saved = await updateStoreSettings(store.id, { bannerAutoOff: next });
      settings.mutate(() => saved);
    });
  };
  // Wait for every PATCH (a failed one must not leave another running past the reload), then put the saved order
  // into the list at once: the reload below returns later, and a second move must not start from the old order.
  const move = (id: string, step: -1 | 1) =>
    act(async () => {
      const moves = movedPositions(data, id, step);
      const results = await Promise.allSettled(
        moves.map((m) => updateAnnouncement(store.id, m.id, { position: m.position })),
      );
      const done = new Map(
        moves.filter((_, i) => results[i]?.status === 'fulfilled').map((m) => [m.id, m.position]),
      );
      slides.mutate((prev) =>
        prev
          .map((s) => ({ ...s, position: done.get(s.id) ?? s.position }))
          .sort((a, b) => a.position - b.position),
      );
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    });
  const kindLabel = (kind: string) => SLIDE_KINDS.find((k) => k.value === kind)?.label ?? kind;

  return (
    <div className="space-y-4 pt-4">
      {error && (
        <ErrorState
          compact
          title={t('Showing the saved banner')}
          message={t("We couldn't refresh it just now.")}
          retryLabel={t('Retry')}
          onRetry={reload}
          unreachable={error.isUnreachable}
        />
      )}
      {failure && (
        <p role="alert" className="text-sm font-semibold text-brand-700">
          {t(failure)}
        </p>
      )}
      <Button fullWidth onClick={() => setOpen({ id: null })}>
        {t('New slide')}
      </Button>
      {data.length === 0 ? (
        <EmptyState
          className="py-6"
          icon={Megaphone}
          title={t('No posted slides')}
          description={t(
            "Post today's special, a holiday menu or news. It shows at the top of your menu from its start to its end.",
          )}
        />
      ) : (
        <ul className="space-y-2">
          {data.map((slide) => (
            <li key={slide.id}>
              <Card padding="sm" className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={t('Open {name}', { name: slide.title })}
                  onClick={() => setOpen({ id: slide.id })}
                  className="min-h-11 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <span className="block truncate font-semibold">{slide.title}</span>
                  <span className="block truncate text-caption text-muted">
                    {t(kindLabel(slide.kind))} · <TimeText iso={slide.startsAt} withDay />
                    {slide.endsAt && (
                      <>
                        {' – '}
                        <TimeText iso={slide.endsAt} withDay />
                      </>
                    )}
                  </span>
                </button>
                <IconButton
                  label={t('Move {name} up', { name: slide.title })}
                  icon={<ArrowUp className="h-4 w-4" />}
                  disabled={busy || movedPositions(data, slide.id, -1).length === 0}
                  onClick={() => void move(slide.id, -1)}
                />
                <IconButton
                  label={t('Move {name} down', { name: slide.title })}
                  icon={<ArrowDown className="h-4 w-4" />}
                  disabled={busy || movedPositions(data, slide.id, 1).length === 0}
                  onClick={() => void move(slide.id, 1)}
                />
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Card as="section" padding="lg" aria-labelledby="banner-auto">
        <h2 id="banner-auto" className="font-extrabold">
          {t('Automatic slides')}
        </h2>
        <p className="text-caption text-muted">
          {t('Worked out from your hours, pre-orders and orders. Switch off any you do not want.')}
        </p>
        {settings.error && !settings.data && (
          <ErrorState
            compact
            title={t('Unable to load the switches.')}
            message={settings.error.message}
            onRetry={settings.reload}
            unreachable={settings.error.isUnreachable}
          />
        )}
        <ul className="mt-2 divide-y divide-line/70">
          {AUTO_SLIDES.map(({ key, label, hint }) => (
            <li key={key} className="flex items-center justify-between gap-3 py-1">
              <span className="min-w-0">
                <span className="block font-semibold">{t(label)}</span>
                <span className="block text-caption text-muted">{t(hint)}</span>
              </span>
              <Switch
                label={t(label)}
                checked={!autoOff.includes(key)}
                disabled={busy || !settings.data}
                onChange={(on) => switchAuto(key, on)}
              />
            </li>
          ))}
        </ul>
      </Card>

      {data.length > 0 && (
        <section aria-labelledby="banner-preview">
          <h2 id="banner-preview" className="eyebrow text-muted">
            {t('Preview on a phone')}
          </h2>
          <div className="mx-auto max-w-[360px]">
            <StoreBanner slides={toPreviewSlides(data)} preview />
          </div>
        </section>
      )}
    </div>
  );
}
