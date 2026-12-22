import { useState, type InputHTMLAttributes } from 'react';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { COUNTRY_CODES, joinPhone, splitPhone } from './phoneRules';

const OPTIONS = COUNTRY_CODES.map((c) => ({ value: c.code, label: `${c.name} ${c.code}` }));

interface PhoneFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> {
  label: string;
  /** The number as stored: `+<code><digits>` (a bare one reads as Indian), or ''. */
  value: string;
  /** The number joined with the picked country's code, or '' while the number box is empty. */
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
}

/**
 * A phone number with its country code (P15): the country picker (India first) beside the number box. Register,
 * Profile's PhoneSheet and checkout use it, so every number reaches the server with its code.
 */
export function PhoneField({ label, value, onChange, error, hint, ...input }: PhoneFieldProps) {
  const [picked, setPicked] = useState(() => splitPhone(value).code);
  // A number shows its own country (one typed with its + moves the picker too); an empty box keeps the picked one.
  const split = splitPhone(value);
  const code = value ? split.code : picked;
  const national = value ? split.national : '';
  return (
    // Wraps at large text sizes: the number box keeps room for its label and a whole number.
    <div className="flex flex-wrap items-start gap-2">
      {/* Down by the number box's label line (text-sm + mb-1.5), so the two boxes sit side by side. */}
      <Select
        label={`${label}: country code`}
        value={code}
        options={OPTIONS}
        onChange={(next) => {
          setPicked(next);
          onChange(joinPhone(next, national));
        }}
        disabled={input.disabled}
        className="w-36 max-w-full shrink-0 pt-6.5"
      />
      <Input
        {...input}
        className="min-w-0 grow basis-40"
        label={label}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="98765 43210"
        value={national}
        onChange={(e) => onChange(joinPhone(code, e.target.value))}
        error={error}
        hint={hint}
      />
    </div>
  );
}
