import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureFlag } from '../../types/api';

const svc = vi.hoisted(() => ({ fetchFeatureFlags: vi.fn(), setFeatureFlag: vi.fn() }));
vi.mock('../../services/admin', () => svc);
const { FeatureSwitches } = await import('./FeatureSwitches');
const { ApiError } = await import('../../services/api');

const flag = (extra: Partial<FeatureFlag> = {}): FeatureFlag => ({
  key: 'pickup_qr',
  description: 'Staff check the code. When off, they hand over by number.',
  enabled: true,
  clientVisible: true,
  rules: {},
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
    expect(await screen.findByText('When on, only for 2 restaurants.')).toBeInTheDocument();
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
});
