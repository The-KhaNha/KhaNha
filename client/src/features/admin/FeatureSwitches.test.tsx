import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureFlag } from '../../types/api';

const svc = vi.hoisted(() => ({
  fetchFeatureFlags: vi.fn(),
  setFeatureFlag: vi.fn(),
  setFeatureFlagRules: vi.fn(),
}));
vi.mock('../../services/admin', () => svc);
const stores = vi.hoisted(() => ({ fetchStores: vi.fn() }));
vi.mock('../../services/stores', () => stores);

// These tests open the rules sheet, go Back through the browser history and wait for a save to land: in a full
// parallel run their waits outlast the 1 s default (each failed that way while passing alone). 3 s here only.
configure({ asyncUtilTimeout: 3000 });
const { FeatureSwitches } = await import('./FeatureSwitches');
const { ApiError } = await import('../../services/api');

const flag = (extra: Partial<FeatureFlag> = {}): FeatureFlag => ({
  key: 'pickup_qr',
  description: 'Staff check the code. When off, they hand over by number.',
  enabled: true,
  clientVisible: true,
  rules: {},
  supportedRules: ['storeIds', 'roles', 'percent'],
  updatedAt: '2026-12-16T10:00:00Z',
  updatedBy: null,
  updatedByName: null,
  ...extra,
});
const theSwitch = () => screen.findByRole('switch', { name: 'Pickup code check' });

describe('FeatureSwitches', () => {
  beforeEach(() => {
    svc.fetchFeatureFlags.mockReset().mockResolvedValue([flag()]);
    svc.setFeatureFlag.mockReset();
    svc.setFeatureFlagRules.mockReset();
    localStorage.clear();
    stores.fetchStores.mockReset().mockResolvedValue({
      stores: [
        { id: 's1', name: 'North', brand: { name: 'Chai' } },
        { id: 's2', name: 'South', brand: { name: 'Chai' } },
      ],
    });
  });

  it('asks before turning one off, saying what stops; Keep changes nothing', async () => {
    render(<FeatureSwitches />);
    fireEvent.click(await theSwitch());
    const sheet = screen.getByRole('dialog', { name: 'Turn off Pickup code check?' });
    expect(within(sheet).getByText(/When off, they hand over by number/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(svc.setFeatureFlag).not.toHaveBeenCalled();
    expect(await theSwitch()).toBeChecked();
  });

  it('turns it off once confirmed, and shows who did', async () => {
    svc.setFeatureFlag.mockResolvedValue(
      flag({ enabled: false, updatedBy: 'u1', updatedByName: 'Asha' }),
    );
    render(<FeatureSwitches />);
    fireEvent.click(await theSwitch());
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText(/Changed by Asha/)).toBeInTheDocument();
    expect(await theSwitch()).not.toBeChecked();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(svc.setFeatureFlag).toHaveBeenCalledExactlyOnceWith('pickup_qr', false);
  });

  it('turns one on without asking, and says who it is limited to', async () => {
    const limited = flag({ enabled: false, rules: { storeIds: ['s1', 's2'] } });
    svc.fetchFeatureFlags.mockResolvedValue([limited]);
    svc.setFeatureFlag.mockResolvedValue({ ...limited, enabled: true });
    render(<FeatureSwitches />);
    expect(await screen.findByText('2 cafés')).toBeInTheDocument();
    fireEvent.click(await theSwitch());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(svc.setFeatureFlag).toHaveBeenCalledExactlyOnceWith('pickup_qr', true);
    expect(await theSwitch()).toBeChecked();
    // A second tap while the first is saving is ignored.
    fireEvent.click(await theSwitch());
    expect(svc.setFeatureFlag).toHaveBeenCalledOnce();
  });

  it('puts the switch back and says why when the change fails', async () => {
    svc.setFeatureFlag.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Too many changes.'));
    render(<FeatureSwitches />);
    fireEvent.click(await theSwitch());
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many changes.');
    expect(await theSwitch()).toBeChecked();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows what is stored when the answer to a change is lost', async () => {
    svc.fetchFeatureFlags
      .mockResolvedValueOnce([flag()])
      .mockResolvedValue([flag({ enabled: false })]);
    svc.setFeatureFlag.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'No answer.'));
    render(<FeatureSwitches />);
    fireEvent.click(await theSwitch());
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No answer.');
    await waitFor(async () => expect(await theSwitch()).not.toBeChecked());
  });

  it('does not open the sheet for one flag while another is saving', async () => {
    const other = flag({ key: 'modifiers', enabled: false });
    svc.fetchFeatureFlags.mockResolvedValue([other, flag()]);
    svc.setFeatureFlag.mockReturnValue(new Promise(() => {}));
    render(<FeatureSwitches />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Dish options' }));
    fireEvent.click(await theSwitch());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a flag with damaged rules as off, as the server treats it', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([flag({ rules: null })]);
    render(<FeatureSwitches />);
    expect(await theSwitch()).not.toBeChecked();
    expect(screen.getByText(/^Off for everyone/)).toBeInTheDocument();
  });

  it('sums up the switches and lists a damaged one first', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([flag({ key: 'modifiers' }), flag({ rules: null })]);
    render(<FeatureSwitches />);
    expect(await screen.findByText('1 on · 1 off')).toBeInTheDocument();
    expect(screen.getAllByRole('switch').map((s) => s.getAttribute('aria-label'))).toEqual([
      'Pickup code check',
      'Dish options',
    ]);
    expect(screen.getByText(/^Off for everyone/)).toHaveClass('text-gold-700');
  });

  it('offers a retry when the list does not load, and nothing before the second factor', async () => {
    svc.fetchFeatureFlags.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Broken.'));
    const { unmount } = render(<FeatureSwitches />);
    expect(await screen.findByText("Feature switches didn't load")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await theSwitch()).toBeInTheDocument();
    unmount();
    svc.fetchFeatureFlags.mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Code.'));
    const { container } = render(<FeatureSwitches />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  const openRules = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit rules for Pickup code check' }),
    );
    return screen.getByRole('dialog', { name: 'Who gets Pickup code check?' });
  };
  const box = (sheet: HTMLElement, name: string) => within(sheet).findByRole('checkbox', { name });

  it('saves the cafés, roles and percentage picked, keeping a café that is not listed', async () => {
    const before = flag({ rules: { storeIds: ['gone-1234-5678'] } });
    const rules = { storeIds: ['gone-1234-5678', 's2'], roles: ['CUSTOMER' as const], percent: 25 };
    svc.fetchFeatureFlags.mockResolvedValue([before]);
    svc.setFeatureFlagRules.mockResolvedValue(flag({ rules }));
    render(<FeatureSwitches />);
    const sheet = await openRules();
    fireEvent.click(await box(sheet, 'Chai: South'));
    expect(await box(sheet, 'Unlisted café (gone-123)')).toBeChecked();
    fireEvent.click(await box(sheet, 'Customers'));
    expect(within(sheet).queryByRole('checkbox', { name: 'Staff accounts' })).toBeNull();
    fireEvent.change(within(sheet).getByLabelText('Percentage of signed-in people'), {
      target: { value: '25' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(
      await screen.findByText('2 cafés · Customers · 25% of signed-in people'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(svc.setFeatureFlagRules).toHaveBeenCalledExactlyOnceWith('pickup_qr', rules);
    expect(svc.setFeatureFlag).not.toHaveBeenCalled();
  });

  it('greys what a switch cannot be limited by, with why, and leaves it out of what is saved', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([
      flag({ supportedRules: ['storeIds'], rules: { percent: 25 } }),
    ]);
    svc.setFeatureFlagRules.mockResolvedValue(flag());
    render(<FeatureSwitches />);
    const sheet = await openRules();
    expect(await box(sheet, 'Chai: North')).toBeEnabled();
    expect(await box(sheet, 'Customers')).toBeDisabled();
    const percent = within(sheet).getByLabelText('Percentage of signed-in people');
    expect(percent).toBeDisabled();
    expect(percent).toHaveAccessibleDescription(
      'This switch is checked per café, not per person. Saving will remove the limit set here.',
    );
    expect(
      within(sheet).getByText('This switch is checked per café, not per person.'),
    ).toBeInTheDocument();
    fireEvent.click(await box(sheet, 'Chai: North'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    await waitFor(() =>
      expect(svc.setFeatureFlagRules).toHaveBeenCalledExactlyOnceWith('pickup_qr', {
        storeIds: ['s1'],
      }),
    );
  });

  it('greys all three for a switch that is the same for everyone', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([flag({ supportedRules: [] })]);
    render(<FeatureSwitches />);
    const sheet = await openRules();
    expect(await box(sheet, 'Chai: North')).toBeDisabled();
    expect(await box(sheet, 'Admins')).toBeDisabled();
    expect(within(sheet).getByLabelText('Percentage of signed-in people')).toBeDisabled();
    expect(within(sheet).getAllByText('This switch is the same for everyone.')).toHaveLength(3);
  });

  it('clears the rules', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([flag({ rules: { percent: 5 } })]);
    svc.setFeatureFlagRules.mockResolvedValue(flag());
    render(<FeatureSwitches />);
    fireEvent.click(within(await openRules()).getByRole('button', { name: /^Clear rules/ }));
    expect(await screen.findByText('Everyone')).toBeInTheDocument();
    expect(svc.setFeatureFlagRules).toHaveBeenCalledExactlyOnceWith('pickup_qr', {});
  });

  it('keeps the sheet open with the server’s reason when a save fails, and sends nothing invalid', async () => {
    svc.setFeatureFlagRules.mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'Bad rules.'));
    render(<FeatureSwitches />);
    const sheet = await openRules();
    const percent = within(sheet).getByLabelText('Percentage of signed-in people');
    fireEvent.change(percent, { target: { value: '150' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(within(sheet).getByRole('alert')).toHaveTextContent('0 to 100');
    expect(svc.setFeatureFlagRules).not.toHaveBeenCalled();
    fireEvent.change(percent, { target: { value: '50' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(await within(sheet).findByText('Bad rules.')).toBeInTheDocument();
    expect(percent).toHaveValue('50');
    // The reload starts in an effect of a later commit than the one that shows the error (TODO 66): wait for it.
    await waitFor(() => expect(svc.fetchFeatureFlags).toHaveBeenCalledTimes(2));
  });

  const goBack = async () => {
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  };

  it('refuses another change to a flag while its rules save is out, its sheet closed', async () => {
    let answer: (saved: FeatureFlag) => void = () => {};
    svc.setFeatureFlagRules.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<FeatureSwitches />);
    fireEvent.click(within(await openRules()).getByRole('button', { name: 'Save rules' }));
    await goBack();
    expect(screen.getByRole('status')).toHaveTextContent('Saving rules');
    fireEvent.click(screen.getByRole('button', { name: 'Edit rules for Pickup code check' }));
    fireEvent.click(await theSwitch());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    answer(flag());
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    await openRules();
  });

  it('leaves another editor open when a save lands after Back', async () => {
    svc.fetchFeatureFlags.mockResolvedValue([flag(), flag({ key: 'modifiers' })]);
    let answer: (saved: FeatureFlag) => void = () => {};
    svc.setFeatureFlagRules.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<FeatureSwitches />);
    fireEvent.click(within(await openRules()).getByRole('button', { name: 'Save rules' }));
    await goBack();
    fireEvent.click(screen.getByRole('button', { name: 'Edit rules for Dish options' }));
    answer(flag({ rules: { percent: 5 } }));
    expect(await screen.findByText('5% of signed-in people')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Who gets Dish options?' })).toBeInTheDocument();
  });

  it('shows the list again when a retry saves after the save and its reload failed', async () => {
    svc.fetchFeatureFlags
      .mockResolvedValueOnce([flag()])
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'No answer.'))
      .mockResolvedValue([flag({ rules: { percent: 5 } })]);
    svc.setFeatureFlagRules
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'No answer.'))
      .mockResolvedValue(flag({ rules: { percent: 5 } }));
    render(<FeatureSwitches />);
    const sheet = await openRules();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText("Feature switches didn't load")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText('5% of signed-in people')).toBeInTheDocument();
    expect(screen.queryByText("Feature switches didn't load")).not.toBeInTheDocument();
  });

  it('offers a retry in the sheet when the cafés do not load', async () => {
    stores.fetchStores.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Broken.'));
    render(<FeatureSwitches />);
    const sheet = await openRules();
    expect(await within(sheet).findByText("Cafés didn't load")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /try again|retry/i }));
    expect(await box(sheet, 'Chai: North')).not.toBeChecked();
  });
});
