import { Profiler, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteSettings } from '../types/api';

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
    const { ApiError } = await import('../services/api');
    throw new ApiError(404, 'NOT_FOUND', 'Not found');
  }),
  assignStagingTeam: vi.fn(),
}));
vi.mock('../services/announcements', () => ({ fetchAnnouncements: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/admin', () => admin);
const complaints = vi.hoisted(() => ({ fetchEscalated: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/complaints', () => complaints);
const whatsapp = vi.hoisted(() => ({ fetchStoreWhatsApp: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/whatsapp', () => whatsapp);
// The real step talks to Supabase Auth (SecondFactor.test.tsx); here it only has to appear and report back.
vi.mock('../features/admin/SecondFactor', () => ({
  SecondFactor: ({ onVerified }: { onVerified: () => void }) => (
    <button onClick={onVerified}>verify second factor</button>
  ),
}));
vi.mock('../services/api', () => ({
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

const { AdminPage } = await import('./Admin');
const { ApiError } = await import('../services/api');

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
  complaintReviewLimit: 2,
  orderWindowHorizonWeeks: 4,
  whatsappMonthlyTemplateCap: 0,
  maxActiveAnnouncements: 3,
  maxBannerSlides: 5,
  newItemDays: 7,
  trendingWindowMinutes: 120,
  trendingMinOrders: 5,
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

function Location() {
  const { pathname, search } = useLocation();
  return <p data-testid="location">{pathname + search}</p>;
}

/** The console where App mounts it, at `path`. */
function renderAt(path: string, wrap: (page: ReactNode) => ReactNode = (page) => page) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/*" element={wrap(<AdminPage />)} />
      </Routes>
      <Location />
    </MemoryRouter>,
  );
}

/** jsdom has no matchMedia: answer the console's desktop query. */
function desktop(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
}

describe('AdminPage', () => {
  afterEach(() => {
    vi.clearAllMocks();
    desktop(false);
  });

  it('lists the sections by group on the hub (a phone)', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin');
    const nav = await screen.findByRole('navigation', { name: 'Admin sections' });
    expect(nav).toHaveTextContent('Needs you');
    expect(screen.getByRole('link', { name: /Complaints/ })).toHaveAttribute(
      'href',
      '/admin/complaints',
    );
    expect(screen.getByRole('link', { name: /Site settings/ })).toHaveAttribute(
      'href',
      '/admin/settings',
    );
    expect(screen.getByRole('link', { name: /Audit log/ })).toHaveAttribute('href', '/admin/audit');
  });

  it('asks for the second factor on a deep link, then opens that section with its query', async () => {
    admin.fetchSiteSettings
      .mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'))
      .mockResolvedValue(saved);
    renderAt('/admin/audit?entityType=feature_flag');
    fireEvent.click(await screen.findByRole('button', { name: 'verify second factor' }));
    expect(await screen.findByText('Coming next.')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/audit?entityType=feature_flag',
    );
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(2);
  });

  it('shows the code prompt when a section read answers MFA_REQUIRED mid-session', async () => {
    // The console's own read passed; the second factor lapses before the section's read.
    admin.fetchSiteSettings
      .mockResolvedValueOnce(saved)
      .mockRejectedValue(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'));
    admin.fetchFeatureFlags.mockRejectedValueOnce(
      new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'),
    );
    renderAt('/admin/flags');
    expect(await screen.findByRole('button', { name: 'verify second factor' })).toBeInTheDocument();
  });

  it('reads site settings once across section switches (a desktop, with the rail)', async () => {
    desktop(true);
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin');
    // The desktop home opens the first queue beside the rail.
    expect(await screen.findByTestId('location')).toHaveTextContent('/admin/complaints');
    fireEvent.click(screen.getByRole('link', { name: /Feature switches/ }));
    expect(await screen.findByText('No feature switches')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Platform notices/ }));
    expect(await screen.findByText('No notices')).toBeInTheDocument();
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(1);
  });

  it('answers an unknown section with the not-found page', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('renders the loaded values', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');

    expect(await screen.findByLabelText('Customer order history')).toHaveValue('20');
    // The staff list limit is a per-store setting now: no field for it here.
    expect(screen.queryByLabelText('Staff board size')).toBeNull();
  });

  it('renders every setting in the registry, the poll intervals and the minimum version included', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');

    expect(await screen.findByLabelText('Items per order')).toHaveValue('30');
    expect(screen.getByLabelText('Order page refresh (ms)')).toHaveValue('4000');
    expect(screen.getByLabelText('Order list refresh (ms)')).toHaveValue('8000');
    expect(screen.getByLabelText('Staff board refresh (ms)')).toHaveValue('4000');
    expect(screen.getByLabelText('Minimum app version')).toHaveValue('0.0.0');
  });

  it('sends a changed poll interval as a number and a version as text', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    admin.updateSiteSettings.mockResolvedValue({
      ...saved,
      orderPollMs: 6000,
      minClientVersion: '0.2.0',
    });
    renderAt('/admin/settings');

    fireEvent.change(await screen.findByLabelText('Order page refresh (ms)'), {
      target: { value: '6000' },
    });
    fireEvent.change(screen.getByLabelText('Minimum app version'), { target: { value: '0.2.0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(admin.updateSiteSettings).toHaveBeenCalledWith({
        orderPollMs: 6000,
        minClientVersion: '0.2.0',
      });
    });
  });

  it('rejects a malformed version before sending', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');

    fireEvent.change(await screen.findByLabelText('Minimum app version'), {
      target: { value: '1.2' },
    });

    expect(await screen.findByText('Enter a version like 1.2.3.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('disables Save until a field changes', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');
    await screen.findByLabelText('Customer order history');

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('disables Save when a changed field is invalid, even though it differs from the saved value', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/settings');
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
    renderAt('/admin/settings', (page) => (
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
    renderAt('/admin/settings');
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
    renderAt('/admin/settings');
    const input = await screen.findByLabelText('Customer order history');

    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Someone else just changed these settings.',
    );
  });
});
