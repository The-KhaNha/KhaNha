import { type ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handled } from '../features/complaints/fixtures';
import type { SiteSettings } from '../types/api';

const admin = vi.hoisted(() => ({
  fetchSiteSettings: vi.fn(),
  updateSiteSettings: vi.fn(),
  fetchAdminBrands: vi.fn().mockResolvedValue([]),
  fetchFeatureFlags: vi.fn().mockResolvedValue([]),
  fetchAdminAudit: vi.fn().mockResolvedValue({ entries: [], nextCursor: null }),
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
const complaints = vi.hoisted(() => ({
  fetchEscalated: vi.fn().mockResolvedValue([]),
  resolveComplaint: vi.fn(),
}));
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
      {/* The way back that the app's top bar gives a phone. */}
      <Link to="/admin">back to hub</Link>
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
    expect(await screen.findByText('Nothing recorded for these filters')).toBeInTheDocument();
    expect(admin.fetchAdminAudit).toHaveBeenCalledWith({ entityType: 'feature_flag' });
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

  it("leaves a lapsed second factor to the console's own read while that is still in flight", async () => {
    let answer = (_: unknown) => {};
    admin.fetchSiteSettings.mockReturnValue(new Promise((_, reject) => (answer = reject)));
    admin.fetchFeatureFlags.mockRejectedValueOnce(
      new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'),
    );
    renderAt('/admin/flags');
    await waitFor(() => expect(admin.fetchFeatureFlags).toHaveBeenCalled());
    // Let the section take the refusal and run its recheck effect.
    await act(() => admin.fetchFeatureFlags.mock.results[0]?.value.catch(() => {}));
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(1);
    await act(async () => answer(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.')));
    expect(screen.getByRole('button', { name: 'verify second factor' })).toBeInTheDocument();
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(1);
  });

  // A recheck that fails for another reason flips the read's loading state, which must not ask again for the same refusal.
  it('rechecks a lapsed second factor once, though the recheck itself keeps failing', async () => {
    // A new error each time, a tick later: a loop then shows as a count, not a hung test.
    admin.fetchSiteSettings.mockImplementation(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new ApiError(429, 'RATE_LIMITED', 'Slow down.')), 5),
        ),
    );
    admin.fetchFeatureFlags.mockImplementationOnce(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.')), 20),
        ),
    );
    renderAt('/admin/flags');
    await new Promise((done) => setTimeout(done, 150));
    expect(admin.fetchSiteSettings).toHaveBeenCalledTimes(2);
  });

  it('offers a retry when the recheck itself fails, and reloads the section', async () => {
    admin.fetchSiteSettings
      .mockResolvedValueOnce(saved)
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Slow down.'))
      .mockResolvedValue(saved);
    admin.fetchFeatureFlags
      .mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'))
      .mockResolvedValue([]);
    renderAt('/admin/flags');
    expect(await screen.findByText("Couldn't check your sign-in")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('No feature switches')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't check your sign-in")).not.toBeInTheDocument();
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

  it('gives the desktop rail its own scroll, held within the window', async () => {
    desktop(true);
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin');
    const rail = await screen.findByRole('complementary', { name: 'Admin sections' });
    expect(rail).toHaveClass('sticky', 'overflow-y-auto', 'max-h-[calc(100dvh-6rem)]');
  });

  const openReads = () =>
    complaints.fetchEscalated.mock.calls.filter(([view]) => view === 'open').length;
  const complaintsRow = () => screen.getByRole('link', { name: /Complaints/ });
  const waiting = [
    handled({ id: 'a', status: 'ESCALATED' }),
    handled({ id: 'b', status: 'ESCALATED' }),
  ];

  it('reads the open complaints once for the console, and again on a return to the hub', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    complaints.fetchEscalated.mockResolvedValueOnce(waiting).mockResolvedValue(waiting.slice(1));
    renderAt('/admin');
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('2'));
    fireEvent.click(screen.getByRole('link', { name: /Feature switches/ }));
    expect(await screen.findByText('No feature switches')).toBeInTheDocument();
    // Another section never reads the queue.
    expect(openReads()).toBe(1);
    fireEvent.click(screen.getByRole('link', { name: 'back to hub' }));
    // One answered meanwhile elsewhere: the hub shows it gone.
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('1'));
    expect(openReads()).toBe(2);
  });

  it('reads the open complaints again on arriving at Complaints from the hub', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    complaints.fetchEscalated.mockResolvedValue(waiting);
    renderAt('/admin');
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('2'));
    fireEvent.click(complaintsRow());
    await waitFor(() => expect(openReads()).toBe(2));
  });

  it('never restarts a re-read that is still out, and reads again after it fails', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    let fail = (_: unknown) => {};
    const held = () => new Promise((_, reject) => (fail = reject));
    complaints.fetchEscalated
      .mockResolvedValueOnce(waiting)
      .mockImplementationOnce(held)
      .mockImplementationOnce(held);
    renderAt('/admin');
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('2'));
    const leaveAndReturn = async () => {
      fireEvent.click(screen.getByRole('link', { name: /Feature switches/ }));
      expect(await screen.findByText('No feature switches')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('link', { name: 'back to hub' }));
      await screen.findByRole('navigation', { name: 'Admin sections' });
    };
    await leaveAndReturn();
    await leaveAndReturn();
    expect(openReads()).toBe(2);
    await act(async () => fail(new ApiError(0, 'UNREACHABLE', 'Offline.')));
    await leaveAndReturn();
    // A retry clears the old error: that is not the read settling.
    await leaveAndReturn();
    expect(openReads()).toBe(3);
  });

  it("reloads the hub's count after a complaint is answered", async () => {
    let open = waiting;
    admin.fetchSiteSettings.mockResolvedValue(saved);
    complaints.fetchEscalated.mockImplementation(async () => open);
    complaints.resolveComplaint.mockImplementation(async () => {
      open = waiting.slice(1);
      return handled({ id: 'a', status: 'RESOLVED', resolution: 'DECLINED' });
    });
    renderAt('/admin');
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('2'));
    fireEvent.click(complaintsRow());
    fireEvent.click((await screen.findAllByRole('button', { name: 'Answer' }))[0]!);
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Decline' }));
    fireEvent.change(screen.getByLabelText('Note for the customer'), { target: { value: 'No' } });
    const before = openReads();
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    // The one shared read: the Complaints page answers through the console's.
    await waitFor(() => expect(openReads()).toBe(before + 1));
    fireEvent.click(screen.getByRole('link', { name: 'back to hub' }));
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('1'));
  });

  it('reads the open complaints again once the second factor is in', async () => {
    const refusal = new ApiError(403, 'MFA_REQUIRED', 'Enter the code.');
    admin.fetchSiteSettings.mockRejectedValueOnce(refusal).mockResolvedValue(saved);
    complaints.fetchEscalated.mockRejectedValueOnce(refusal).mockResolvedValue(waiting);
    renderAt('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'verify second factor' }));
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('2'));
  });

  it('answers an unknown section with the not-found page', async () => {
    admin.fetchSiteSettings.mockResolvedValue(saved);
    renderAt('/admin/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
