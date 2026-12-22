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
  // The box keeps what was typed (a lone + included) and the picker what was picked. `sent` is the value this field
  // last gave out: a value that differs came from outside (a draft restored, a sheet opened) and is shown afresh.
  const [state, setState] = useState(() => ({ ...splitPhone(value), sent: value }));
  if (value !== state.sent) setState({ ...splitPhone(value), sent: value });
  const { code, national } = state;
  const change = (nextCode: string, nextNational: string) => {
    const joined = joinPhone(nextCode, nextNational);
    setState({ code: nextCode, national: nextNational, sent: joined });
    onChange(joined);
  };
  return (
    // Wraps at large text sizes: the number box keeps room for its label and a whole number.
    <div className="flex flex-wrap items-start gap-2">
      {/* Down by the number box's label line (text-sm + mb-1.5), so the two boxes sit side by side. */}
      <Select
        label={`${label}: country code`}
        value={code}
        options={OPTIONS}
        // A number typed with its own + names its country itself: picking another clears it for retyping.
        onChange={(next) => change(next, national.trim().startsWith('+') ? '' : national)}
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
        onChange={(e) => change(code, e.target.value)}
        error={error}
        hint={hint}
      />
    </div>
  );
}
