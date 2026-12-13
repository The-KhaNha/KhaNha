import { Compass } from 'lucide-react';
import { ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { useT } from '../lib/i18n';

export function NotFoundPage() {
  const t = useT();
  return (
    <EmptyState
      icon={Compass}
      tone="neutral"
      title={t('Page not found')}
      description={t("The page you're looking for doesn't exist or has moved.")}
      action={
        <ButtonLink to="/" size="lg">
          {t('Go Home')}
        </ButtonLink>
      }
    />
  );
}
