import { Select } from '../../components/Select';
import { timeOptions } from './hoursRules';

/** A time of day picked from 15-minute steps (a saved off-step time stays selectable). Value is "HH:MM". */
export function TimeSelect({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      label={label}
      value={value}
      options={timeOptions(value)}
      onChange={onChange}
      disabled={disabled}
      className="min-w-24 flex-1"
    />
  );
}
