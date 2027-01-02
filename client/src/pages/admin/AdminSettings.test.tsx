import { Profiler, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteSettings } from '../../types/api';

const admin = vi.hoisted(() => ({
  fetchSiteSettings: vi.fn(),
  updateSiteSettings: vi.fn(),
  fetchAdminBrands: vi.fn().mockResolvedValue([]),
  fetchFeatureFlags: vi.fn().mockResolvedValue([]),
  setFeatureFlag: vi.fn(),
  createBrand: vi.fn(),
  createOwnerInvite: vi.fn(),
  revokeOwnerInvite: vi.fn(),
  // As in production, where the route does not exist: the Team access section renders nothing.
  fetchStagingTeam: vi.fn(async () => {
    const { ApiError } = await import('../../services/api');
    throw new ApiError(404, 'NOT_FOUND', 'Not found');
  }),
  assignStagingTeam: vi.fn(),
}));
vi.mock('../../services/announcements', () => ({
  fetchAnnouncements: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../services/admin', () => admin);
const complaints = vi.hoisted(() => ({ fetchEscalated: vi.fn().mockResolvedValue([]) }));
vi.mock('../../services/complaints', () => complaints);
const whatsapp = vi.hoisted(() => ({ fetchStoreWhatsApp: vi.fn().mockResolvedValue([]) }));
vi.mock('../../services/whatsapp', () => whatsapp);
// The real step talks to Supabase Auth (SecondFactor.test.tsx); here it only has to appear and report back.
vi.mock('../../features/admin/SecondFactor', () => ({
  SecondFactor: ({ onVerified }: { onVerified: () => void }) => (
    <button onClick={onVerified}>verify second factor</button>
  ),
}));
vi.mock('../../services/api', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
}));

const { AdminPage } = await import('../Admin');
const { ApiError } = await import('../../services/api');
const { SETTING_FIELDS, SETTING_GROUPS, groupKeys } =
  await import('../../features/admin/settingsRules');

const saved: SiteSettings = {
  customerOrderHistoryLimit: 20,
  maxLinesPerOrder: 30,
  orderPollMs: 4000,
  ordersPollMs: 8000,
  staffBoardPollMs: 4000,
  clientErrorSamplePercent: 100,
  maxCancellationFeePercent: 0,
  standardCancelMinutes: 1,
  holdTtlSeconds: 600,
  defaultCommissionBps: 0,
  complaintWindowHours: 24,
  reviewWindowDays: 7,
  ratingMinCount: 5,
  ratingPriorMean: 4,
  ratingPriorWeight: 10,
  complaintReviewLimit: 2,
  orderWindowHorizonWeeks: 4,
  pickupReminderMinutes: 30,
  whatsappMonthlyTemplateCap: 0,
  maxPendingCheckouts: 5,
  discoveryRadiusKm: 5,
  storeRankWeightDistance: 50,
  storeRankWeightRating: 30,
  storeRankWeightPopularity: 20,
  maxFavouriteStores: 50,
  maxActiveAnnouncements: 3,
  maxBannerSlides: 5,
  newItemDays: 7,
  trendingWindowMinutes: 120,
  trendingMinOrders: 5,
  usualsMinOrders: 2,
  usualsHalfLifeDays: 30,
  grievanceOfficerName: '',
  grievanceOfficerDesignation: '',
  grievanceOfficerEmail: '',
  grievanceOfficerPhone: '',
  sellerLegalName: '',
  sellerAddress: '',
  supportEmail: '',
  minClientVersion: '0.0.0',
  updatedAt: '2026-09-27T00:00:00Z',
};

/** The console where App mounts it, at `path`. */
function renderAt(path: string, wrap: (page: ReactNode) => ReactNode = (page) => page) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/*" element={wrap(<AdminPage />)} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Moves between groups without unmounting the console, as its back links do. */
function GoTo({ group }: { group: string }) {
  const navigate = useNavigate();
  return <button onClick={() => navigate(`/admin/settings/${group}`)}>go {group}</button>;
}

/** Starts an Ordering save that stays unanswered until `answer` is called. */
async function startSlowOrderingSave() {
  let answer!: (settings: SiteSettings) => void;
  admin.fetchSiteSettings.mockResolvedValue(saved);
  admin.updateSiteSettings.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  renderAt('/admin/settings/ordering', (page) => (
    <>
      <GoTo group="ordering" />
      <GoTo group="complaints" />
      {page}
    </>
  ));
  fireEvent.change(await screen.findByLabelText('Customer order history'), {
    target: { value: '25' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'go complaints' }));
  return (settings: SiteSettings) => act(async () => answer(settings));
}

describe('site settings', () => {
  afterEach(() => vi.clearAllMocks());

  it('renders the loaded values', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings/ordering');

    expect(await screen.findByLabelText('Customer order history')).toHaveValue('20');
    // The staff list limit is a per-store setting now: no field for it here.
    expect(screen.queryByLabelText('Staff board size')).toBeNull();
  });

  it.each(SETTING_GROUPS)('renders every setting of the $label group', async ({ id, label }) => {
    admin.fetchSiteSettings.mockImplementation(
      () => new Promise((r) => setTimeout(() => r(saved), 30)),
    );
    renderAt(`/admin/settings/${id}`);

    expect(await screen.findByRole('heading', { name: label })).toBeInTheDocument();
    // The heading is there before the settings load, so wait for each field. The read answers late
    // on purpose: a check that races the load then fails every run instead of once in a full suite.
    for (const key of groupKeys(id))
      expect(await screen.findByLabelText(SETTING_FIELDS[key].label)).toHaveValue(
        String(saved[key]),
      );
    expect(screen.getAllByRole('textbox')).toHaveLength(groupKeys(id).length);
  });

  it('sends a changed poll interval as a number and a version as text', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      orderPollMs: 6000,
      minClientVersion: '0.2.0',
    });
    renderAt('/admin/settings/app-health');

    fireEvent.change(await screen.findByLabelText('Order page refresh (milliseconds)'), {
      target: { value: '6000' },
    });
    fireEvent.change(screen.getByLabelText('Minimum app version'), { target: { value: '0.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    // Only the risky change is spelt out: the poll interval saves without asking.
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Minimum app version: 0.0.0 → 0.2.0');
    expect(dialog).not.toHaveTextContent('Order page refresh');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(admin.updateSiteSettings).toHaveBeenCalledWith({
        orderPollMs: 6000,
        minClientVersion: '0.2.0',
      });
    });
  });

  it('rejects a malformed version before sending', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings/app-health');

    fireEvent.change(await screen.findByLabelText('Minimum app version'), {
      target: { value: '1.2' },
    });

    expect(await screen.findByText('Enter a version like 1.2.3.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('disables Save until a field changes', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings/ordering');
    await screen.findByLabelText('Customer order history');

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('disables Save when a changed field is invalid, even though it differs from the saved value', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings/ordering');
    const input = await screen.findByLabelText('Customer order history');

    fireEvent.change(input, { target: { value: '0' } });

    expect(await screen.findByText('Must be between 1 and 200.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('confirms a save and keeps keyboard focus on the page, not <body>', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      updatedAt: '2026-09-28T00:00:00Z',
    });
    // Where focus is in the commit that shows the confirmation. Moving it in a later task (useEffect after an awaited
    // save) leaves it on <body> in between, where a key pressed meanwhile would land; on a busy machine the check
    // below could also run in that gap.
    let focusAtCommit: Element | null = null;
    renderAt('/admin/settings/ordering', (page) => (
      <Profiler
        id="admin"
        onRender={() => {
          if (!focusAtCommit && document.querySelector('[role="status"]'))
            focusAtCommit = document.activeElement;
        }}
      >
        {page}
      </Profiler>
    ));
    fireEvent.change(await screen.findByLabelText('Customer order history'), {
      target: { value: '25' },
    });
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    fireEvent.click(save);

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Saved');
    expect(focusAtCommit).toBe(status);
    expect(document.activeElement).toBe(status);
    // Typing again hides the confirmation until the next save.
    fireEvent.change(screen.getByLabelText('Customer order history'), { target: { value: '26' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('sends only the field that changed', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockResolvedValue({ ...saved, customerOrderHistoryLimit: 25 });
    renderAt('/admin/settings/ordering');
    const input = await screen.findByLabelText('Customer order history');

    fireEvent.change(input, { target: { value: '25' } });
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);

    await waitFor(() => {
      expect(admin.updateSiteSettings).toHaveBeenCalledWith({ customerOrderHistoryLimit: 25 });
    });
  });

  it('shows the API error message from a failed save', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Someone else just changed these settings.'),
    );
    renderAt('/admin/settings/ordering');
    const input = await screen.findByLabelText('Customer order history');

    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Someone else just changed these settings.',
    );
  });

  it('lists the groups with their current values', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');

    const link = await screen.findByRole('link', { name: /Cancellation and commission/ });
    expect(link).toHaveAttribute('href', '/admin/settings/cancellation');
    expect(link).toHaveTextContent('Free cancel 1 min · fee 0%');
    expect(within(link.closest('ul')!).getAllByRole('link')).toHaveLength(SETTING_GROUPS.length);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('answers an unknown group with the not-found page', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('shows the values the server returned after a save', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    // Someone else changed another group meanwhile, and this group's other field too.
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      maxLinesPerOrder: 40,
      complaintWindowHours: 48,
      updatedAt: '2026-09-28T00:00:00Z',
    });
    renderAt('/admin/settings/ordering');

    fireEvent.change(await screen.findByLabelText('Customer order history'), {
      target: { value: '25' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByLabelText('Items per order')).toHaveValue('40');
    expect(screen.getByLabelText('Customer order history')).toHaveValue('25');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByLabelText('Complaint window (hours)')).toBeNull();
  });

  it('leaves out a setting an older API does not send, and saves the others without it', async () => {
    const { usualsMinOrders: _min, usualsHalfLifeDays: _days, ...older } = saved;
    admin.fetchSiteSettings.mockResolvedValue(older as SiteSettings);
    admin.updateSiteSettings.mockResolvedValue({ ...older, maxLinesPerOrder: 40 } as SiteSettings);
    renderAt('/admin/settings/ordering');

    fireEvent.change(await screen.findByLabelText('Items per order'), { target: { value: '40' } });
    expect(screen.queryByLabelText(SETTING_FIELDS.usualsMinOrders.label)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
    expect(admin.updateSiteSettings).toHaveBeenCalledWith({ maxLinesPerOrder: 40 });
  });

  it("keeps this group's draft when another group's save completes", async () => {
    const answer = await startSlowOrderingSave();
    fireEvent.change(screen.getByLabelText('Complaint window (hours)'), {
      target: { value: '48' },
    });

    await answer({ ...saved, customerOrderHistoryLimit: 25, updatedAt: '2026-09-28T00:00:00Z' });

    expect(screen.getByLabelText('Complaint window (hours)')).toHaveValue('48');
  });

  it('ignores a save answered after a newer one', async () => {
    const answer = await startSlowOrderingSave();
    // What a read answers once both saves are in.
    admin.fetchSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      complaintWindowHours: 48,
      updatedAt: '2026-09-29T00:00:00Z',
    });
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      complaintWindowHours: 48,
      updatedAt: '2026-09-29T00:00:00Z',
    });
    fireEvent.change(screen.getByLabelText('Complaint window (hours)'), {
      target: { value: '48' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('status');

    await answer({ ...saved, customerOrderHistoryLimit: 25, updatedAt: '2026-09-28T00:00:00Z' });

    expect(screen.getByLabelText('Complaint window (hours)')).toHaveValue('48');
  });

  it('reads the settings again when a save is answered with an older stamp', async () => {
    // updated_at is the transaction's start: the later write can carry the earlier time.
    const row = { ...saved, customerOrderHistoryLimit: 25, updatedAt: '2026-09-26T00:00:00Z' };
    admin.fetchSiteSettings.mockResolvedValueOnce(saved).mockResolvedValue(row);
    admin.updateSiteSettings.mockResolvedValue(row);
    renderAt('/admin/settings/ordering');

    fireEvent.change(await screen.findByLabelText('Customer order history'), {
      target: { value: '25' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByLabelText('Customer order history')).toHaveValue('25');
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(2);
  });

  it('reads the settings again when another save was answered while this one was out', async () => {
    const answer = await startSlowOrderingSave();
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      complaintWindowHours: 48,
      updatedAt: '2026-09-28T00:00:00Z',
    });
    fireEvent.change(screen.getByLabelText('Complaint window (hours)'), {
      target: { value: '48' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('status');
    admin.fetchSiteSettings.mockResolvedValue({
      ...saved,
      customerOrderHistoryLimit: 25,
      complaintWindowHours: 48,
      updatedAt: '2026-09-28T00:00:00Z',
    });

    // Committed first, started last: a later stamp on a snapshot without the complaints change.
    await answer({ ...saved, customerOrderHistoryLimit: 25, updatedAt: '2026-09-29T00:00:00Z' });

    await waitFor(() =>
      expect(screen.getByLabelText('Complaint window (hours)')).toHaveValue('48'),
    );
  });

  it('asks before saving the commission, with old and new values', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      defaultCommissionBps: 250,
      updatedAt: '2026-09-28T00:00:00Z',
    });
    renderAt('/admin/settings/cancellation');

    fireEvent.change(await screen.findByLabelText('Default platform commission (basis points)'), {
      target: { value: '250' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Default platform commission (basis points): 0 → 250');
    expect(admin.updateSiteSettings).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(admin.updateSiteSettings).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Default platform commission (basis points)')).toHaveValue('250');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }),
    );
    const status = await screen.findByRole('status');
    expect(document.activeElement).toBe(status);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(admin.updateSiteSettings).toHaveBeenCalledExactlyOnceWith({ defaultCommissionBps: 250 });
  });
});
