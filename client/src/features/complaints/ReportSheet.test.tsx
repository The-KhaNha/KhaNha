import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { complaint } from './fixtures';

const api = vi.hoisted(() => ({ reportOrder: vi.fn(), writeToOfficer: vi.fn() }));
vi.mock('../../services/complaints', () => api);
const photo = vi.hoisted(() => ({
  state: { status: 'idle', error: null as string | null },
  upload: vi.fn(),
  retry: vi.fn(),
}));
vi.mock('../manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({ ...photo.state, upload: photo.upload, retry: photo.retry }),
}));

const { ReportSheet } = await import('./ReportSheet');
const { ApiError } = await import('../../services/api');

const onChanged = vi.fn();
const onClose = vi.fn();
const order = { id: 'o1', orderNumber: 12 };
const show = (o: typeof order | null = order) =>
  render(<ReportSheet order={o} onChanged={onChanged} onClose={onClose} />);
const typeBody = (value: string) =>
  fireEvent.change(screen.getByLabelText('Tell us more'), { target: { value } });
const chosen = new File(['x'], 'tea.jpg', { type: 'image/jpeg' });
const pickPhoto = () =>
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [chosen] } });

beforeEach(() => {
  vi.resetAllMocks();
  photo.state = { status: 'idle', error: null };
});

describe('ReportSheet', () => {
  it('points at the counter first, and will not send an empty complaint', () => {
    show();
    expect(screen.getByText(/Tell the café's counter first/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Tell us what happened.')).toBeInTheDocument();
    expect(api.reportOrder).not.toHaveBeenCalled();
  });

  it('sends the kind and the trimmed words for the order, then closes when there is no photo', async () => {
    api.reportOrder.mockResolvedValue(complaint());
    show();
    typeBody('  I got a tea  ');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.reportOrder).toHaveBeenCalledWith('o1', { kind: 'WRONG_ITEM', body: 'I got a tea' });
    expect(onChanged).toHaveBeenCalled();
  });

  it('writes to the grievance officer about no order', async () => {
    api.writeToOfficer.mockResolvedValue(complaint({ order: null, status: 'ESCALATED' }));
    show(null);
    expect(
      screen.getByRole('heading', { name: 'Contact the grievance officer' }),
    ).toBeInTheDocument();
    typeBody('The app lost my payment');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.writeToOfficer).toHaveBeenCalledWith({
      kind: 'OTHER',
      body: 'The app lost my payment',
    });
  });

  it('offers no photo on a letter to the grievance officer', () => {
    show(null);
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /photo/i })).not.toBeInTheDocument();
  });

  it('a refused complaint keeps what was typed and says why', async () => {
    api.reportOrder.mockRejectedValue(new ApiError(409, 'COMPLAINT_EXISTS', 'Already reported.'));
    show();
    typeBody('I got a tea');
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already reported.');
    expect(screen.getByLabelText('Tell us more')).toHaveValue('I got a tea');
    expect(screen.getByText('tea.jpg')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends the photo after the complaint, and a failed upload keeps the typed text with Try again', async () => {
    api.reportOrder.mockResolvedValue(complaint({ body: 'I got a tea' }));
    const view = show();
    typeBody('I got a tea');
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    // The complaint went first; the photo starts on the sent complaint.
    expect(
      await screen.findByText('We have your complaint. Your photo goes next.'),
    ).toBeInTheDocument();
    expect(api.reportOrder).toHaveBeenCalledWith('o1', { kind: 'WRONG_ITEM', body: 'I got a tea' });
    await waitFor(() => expect(photo.upload).toHaveBeenCalledWith(chosen));
    expect(onClose).not.toHaveBeenCalled();

    photo.state = { status: 'failed', error: 'The photo was refused. Please try again.' };
    view.rerender(<ReportSheet order={order} onChanged={onChanged} onClose={onClose} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The photo was refused');
    // The words are still there, on the sent complaint, and the photo can be tried again.
    expect(screen.getByText('I got a tea')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(photo.retry).toHaveBeenCalled();
  });
});
