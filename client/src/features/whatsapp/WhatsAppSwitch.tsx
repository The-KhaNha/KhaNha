import { useState } from 'react';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Switch } from '../../components/Switch';
import { errorText } from '../../lib/errorText';
import { disconnectWhatsApp, setWhatsAppUpdates } from '../../services/whatsapp';
import { currentSessionEpoch, selectUser, useAuthStore } from '../auth/authStore';
import { useConfig } from '../config/useConfig';

/**
 * Profile's WhatsApp row (P7-B.3a): whether a chat is linked, the switch for order updates, and Disconnect. Each
 * change re-reads the profile, so the state shown is the server's. Nothing while `notifications_whatsapp` is off.
 */
export function WhatsAppSwitch() {
  const user = useAuthStore(selectUser);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const config = useConfig();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (config.features.notifications_whatsapp !== true || !user) return null;
  const linked = user.whatsapp?.linked === true;

  async function change(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      // Also after a failure: the change may have been saved and only its answer lost.
      await refreshProfile(currentSessionEpoch());
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <div className="border-t border-line/70 px-5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold">Updates on WhatsApp</p>
          <p className="text-caption text-muted">
            {linked
              ? 'Your WhatsApp is connected.'
              : 'Not connected. Use "Get updates on WhatsApp" on an order.'}
          </p>
        </div>
        {linked && (
          <Switch
            label="Updates on WhatsApp"
            checked={user.whatsapp?.updates === true}
            disabled={busy}
            onChange={(on) => void change(() => setWhatsAppUpdates(on))}
          />
        )}
      </div>
      {linked && (
        <Button variant="ghost" className="mt-1" disabled={busy} onClick={() => setAsking(true)}>
          Disconnect WhatsApp
        </Button>
      )}
      {error && (
        <p role="alert" className="text-caption font-semibold text-brand-700">
          {error}
        </p>
      )}
      {asking && (
        <ConfirmSheet
          title="Disconnect WhatsApp?"
          text="You'll stop getting order updates on WhatsApp. You can connect again from any order."
          confirmLabel="Disconnect"
          busy={busy}
          onConfirm={() => void change(disconnectWhatsApp)}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
