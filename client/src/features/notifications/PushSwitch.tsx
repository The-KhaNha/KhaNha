import { Switch } from '../../components/Switch';
import { usePush } from './usePush';

/** Profile's on/off switch for pushes on this device. Renders nothing where push cannot work. */
export function PushSwitch() {
  const push = usePush();
  if (!push.enabled || !push.supported || !push.checked) return null;
  const denied = push.permission === 'denied';
  return (
    <div className="flex items-center gap-3 border-t border-line/70 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold">Alerts on this device</p>
        {denied && <p className="text-caption text-muted">Blocked in your browser settings.</p>}
        {push.error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {push.error}
          </p>
        )}
      </div>
      <Switch
        label="Alerts on this device"
        checked={push.subscribed}
        disabled={push.busy || denied}
        onChange={(on) => void (on ? push.subscribe() : push.unsubscribe())}
      />
    </div>
  );
}
