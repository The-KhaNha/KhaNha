import { StrictMode } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const photo = vi.hoisted(() => ({ upload: vi.fn(), retry: vi.fn() }));
vi.mock('../manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({ status: 'idle', error: null, upload: photo.upload, retry: photo.retry }),
}));

const { ComplaintPhotoSend } = await import('./ComplaintPhotoSend');

describe('ComplaintPhotoSend', () => {
  it('starts again after a StrictMode replay, whose cleanup aborts the first upload', () => {
    const file = new File(['x'], 'tea.jpg', { type: 'image/jpeg' });
    render(
      <StrictMode>
        <ComplaintPhotoSend complaintId="c1" file={file} onSent={() => {}} />
      </StrictMode>,
    );
    // Mount, cleanup (aborts), mount again: the last start is the one that lives.
    expect(photo.upload).toHaveBeenCalledTimes(2);
  });

  it('starts once outside StrictMode', () => {
    photo.upload.mockClear();
    const file = new File(['x'], 'tea.jpg', { type: 'image/jpeg' });
    render(<ComplaintPhotoSend complaintId="c1" file={file} onSent={() => {}} />);
    expect(photo.upload).toHaveBeenCalledTimes(1);
  });
});
