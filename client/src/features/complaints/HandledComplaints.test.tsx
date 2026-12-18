import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandledComplaint } from '../../types/api';
import { handled } from './fixtures';

const api = vi.hoisted(() => ({ fetchComplaintPhoto: vi.fn() }));
vi.mock('../../services/complaints', () => api);

const { HandledComplaints } = await import('./HandledComplaints');
const { ApiError } = await import('../../services/api');

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const answer = vi.fn();
const reload = vi.fn();
const onView = vi.fn();
const show = (
  data: HandledComplaint[] | null,
  extra: {
    isLoading?: boolean;
    error?: InstanceType<typeof ApiError> | null;
    refund?: boolean;
  } = {},
) =>
  render(
    <HandledComplaints
      read={{
        data,
        isLoading: extra.isLoading ?? false,
        error: extra.error ?? null,
        reload,
        updatedAt: NOW,
      }}
      view="open"
      onView={onView}
      refund={extra.refund ?? true}
      answer={answer}
    />,
  );

beforeEach(() => {
  vi.resetAllMocks();
  // Ages are measured to the live clock: pin it (only Date, so waitFor and the timers still run).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('HandledComplaints', () => {
  it('shows each open complaint against its 48 hours, with its photo fetched as a blob', async () => {
    const created = vi.fn(() => 'blob:photo');
    const revoked = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }),
    );
    api.fetchComplaintPhoto.mockResolvedValue(new Blob(['webp'], { type: 'image/webp' }));
    // 12 hours old.
    const view = show([handled({ photo: 'READY' })]);
    expect(screen.getByText('12 of 48 hours used')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '12');
    const img = await screen.findByRole('img', { name: 'Photo of the problem' });
    expect(img).toHaveAttribute('src', 'blob:photo');
    expect(api.fetchComplaintPhoto).toHaveBeenCalledWith('c1');
    view.unmount();
    // The object URL does not outlive the screen.
    expect(revoked).toHaveBeenCalledWith('blob:photo');
  });

  it('a photo that will not load says so and retries', async () => {
    api.fetchComplaintPhoto.mockRejectedValueOnce(new ApiError(500, 'X', 'Photo server down'));
    show([handled({ photo: 'READY' })]);
    expect(await screen.findByText('Photo server down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('says where a photo that is not ready stands, without fetching it', () => {
    show([handled({ photo: 'PROCESSING' }), handled({ id: 'c2', photo: 'FAILED' })]);
    expect(screen.getByText('The photo is being checked.')).toBeInTheDocument();
    expect(screen.getByText("The photo couldn't be used.")).toBeInTheDocument();
    expect(api.fetchComplaintPhoto).not.toHaveBeenCalled();
  });

  it('offers no answer once the 48 hours are over: an admin takes it over', () => {
    show([handled({ createdAt: '2026-12-15T00:00:00.000Z' })]);
    expect(screen.getByText('Past 48 hours: an admin takes it over.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument();
  });

  it.each([
    [true, 'OPEN', true],
    [true, 'ESCALATED', false],
    [false, 'OPEN', false],
    [false, 'ESCALATED', true],
  ] as const)('a café (%s) is offered Answer on a %s one: %s', (refund, status, offered) => {
    show([handled({ status, createdAt: new Date(NOW - 3_600_000).toISOString() })], { refund });
    expect(screen.queryByRole('button', { name: 'Answer' }) !== null).toBe(offered);
  });

  it('a decline needs a reason, then sends it and reloads the list', async () => {
    answer.mockResolvedValue(
      handled({
        status: 'RESOLVED',
        resolution: 'DECLINED',
        resolutionNote: 'Checked at the counter',
      }),
    );
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Decline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(screen.getByText('Tell the customer why.')).toBeInTheDocument();
    expect(answer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Note for the customer'), {
      // An invisible character at the end, which the API trims too: what is saved is what was sent.
      target: { value: ' Checked at the counter\u200b ' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(answer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'c1' }),
      'DECLINED',
      'Checked at the counter',
    );
  });

  it('an answer the API did not take (someone answered first) keeps the sheet, says so, and reloads', async () => {
    answer.mockResolvedValue(
      handled({ status: 'RESOLVED', resolution: 'PUT_RIGHT', resolutionNote: 'First reply' }),
    );
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.change(screen.getByLabelText('Note for the customer'), {
      target: { value: 'My reply' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent).join(' ')).toContain(
      'This complaint was already answered.',
    );
    expect(reload).toHaveBeenCalled();
  });

  it('says so above the list too, so it stays when the answered complaint leaves the open list', async () => {
    answer.mockResolvedValue(
      handled({ status: 'RESOLVED', resolution: 'PUT_RIGHT', resolutionNote: 'First reply' }),
    );
    const view = show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    await screen.findAllByRole('alert');
    view.rerender(
      <HandledComplaints
        read={{ data: [], isLoading: false, error: null, reload, updatedAt: NOW }}
        view="open"
        onView={onView}
        refund
        answer={answer}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This complaint was already answered. The answer that stands is under Answered.',
    );
  });

  it('a refund hand-over an admin resolved since still counts as saved', async () => {
    answer.mockResolvedValue(
      handled({
        status: 'RESOLVED',
        resolution: 'PUT_RIGHT',
        escalationReason: 'REFUND_ASKED',
        storeNote: 'Refund',
      }),
    );
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Ask an admin for a refund' }));
    fireEvent.change(screen.getByLabelText('Note for the admin'), { target: { value: 'Refund' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a note of nothing visible is sent as none, as the API keeps it', async () => {
    answer.mockResolvedValue(
      handled({ status: 'RESOLVED', resolution: 'PUT_RIGHT', resolutionNote: null }),
    );
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.change(screen.getByLabelText('Note for the customer'), {
      target: { value: '\uFE0F' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(answer).toHaveBeenCalledWith(expect.anything(), 'PUT_RIGHT', '');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a refund hand-over is saved when the complaint comes back ESCALATED with the note', async () => {
    answer.mockResolvedValue(
      handled({ status: 'ESCALATED', escalationReason: 'REFUND_ASKED', storeNote: 'Refund' }),
    );
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Ask an admin for a refund' }));
    fireEvent.change(screen.getByLabelText('Note for the admin'), { target: { value: 'Refund' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('measures age to the live clock, not to when the list was read', () => {
    show([handled({ createdAt: new Date(NOW - 49 * 3_600_000).toISOString() })]);
    expect(screen.getByText('Past 48 hours: an admin takes it over.')).toBeInTheDocument();
  });

  it('a refused answer keeps the sheet and the note, with the reason', async () => {
    answer.mockRejectedValue(new ApiError(409, 'INVALID_STATUS_TRANSITION', 'Already answered.'));
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.change(screen.getByLabelText('Note for the customer'), {
      target: { value: 'Sorry' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' })));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already answered.');
    expect(screen.getByLabelText('Note for the customer')).toHaveValue('Sorry');
    expect(reload).not.toHaveBeenCalled();
  });

  it('an admin is not offered the refund hand-over; a café is', () => {
    const view = show([handled({ status: 'ESCALATED' })], { refund: false });
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    expect(screen.queryByRole('option', { name: 'Ask an admin for a refund' })).toBeNull();
    view.unmount();
    show([handled()]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    expect(screen.getByRole('option', { name: 'Ask an admin for a refund' })).toBeInTheDocument();
  });

  it('shows why an admin has it and what the café said', () => {
    show(
      [
        handled({
          status: 'ESCALATED',
          escalationReason: 'REFUND_ASKED',
          storeNote: 'Refund, please',
        }),
      ],
      { refund: false },
    );
    expect(screen.getByText('The café asked for a refund')).toBeInTheDocument();
    expect(screen.getByText('Refund, please')).toBeInTheDocument();
  });

  it('shows an answered one with its answer and no Answer button', () => {
    show([
      handled({
        status: 'RESOLVED',
        resolution: 'DECLINED',
        resolutionNote: 'Checked',
        resolvedAt: NOW.toString() && '2026-12-18T01:00:00.000Z',
      }),
    ]);
    expect(screen.getByText('Declined')).toBeInTheDocument();
    expect(screen.getByText('Checked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument();
  });

  it('switches between open and answered', () => {
    show([]);
    expect(screen.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Answered' }));
    expect(onView).toHaveBeenCalledWith('resolved');
  });

  it('has a loading, an empty and an error state with a retry', () => {
    const loading = show(null, { isLoading: true });
    expect(screen.getByLabelText('Loading complaints')).toBeInTheDocument();
    loading.unmount();
    const empty = show([]);
    expect(screen.getByText('No open complaints.')).toBeInTheDocument();
    empty.unmount();
    show(null, { error: new ApiError(500, 'X', 'Server down') });
    expect(screen.getByText('Server down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(reload).toHaveBeenCalled();
  });
});
