import { Select } from '../../components/Select';
import { useT } from '../../lib/i18n';
import { PRE_ORDER_LIMITS } from './preOrderRules';

/** "The same day" to "13 days before", for a pre-order's opening and closing: picked, never typed. */
export function DaysBeforeSelect({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (days: number) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const options = Array.from({ length: PRE_ORDER_LIMITS.daysBeforeMax + 1 }, (_, n) => ({
    value: String(n),
    label:
      n === 0
        ? t('The same day')
        : n === 1
          ? t('1 day before')
          : t('{count} days before', { count: n }),
  }));
  return (
    <Select
      label={label}
      value={String(value)}
      options={options}
      onChange={(v) => onChange(Number(v))}
      disabled={disabled}
      className="min-w-32 flex-1"
    />
  );
}
