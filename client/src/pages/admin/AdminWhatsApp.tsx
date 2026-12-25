import { useAdminSite } from '../../features/admin/adminGate';
import { StoreWhatsApp } from '../../features/admin/StoreWhatsApp';

/** `/admin/whatsapp`: each café's WhatsApp number, Off → Waiting for Meta → Live. */
export function AdminWhatsAppPage() {
  const { settings } = useAdminSite();
  return <StoreWhatsApp monthlyCap={settings?.whatsappMonthlyTemplateCap} />;
}
