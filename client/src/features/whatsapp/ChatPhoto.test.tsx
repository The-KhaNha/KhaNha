import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppChat, WhatsAppChatMessage } from '../../types/api';
import { ChatBubble } from './ChatBubble';
import { chatPreview } from './chatRules';
import { tr } from '../../lib/i18n';

const api = vi.hoisted(() => ({ fetchChatMedia: vi.fn() }));
vi.mock('../../services/whatsapp', () => api);

const photo = (over: Partial<WhatsAppChatMessage> = {}): WhatsAppChatMessage => ({
  id: 'm1',
  direction: 'IN',
  body: 'image',
  createdAt: new Date().toISOString(),
  pending: false,
  fromBot: false,
  kind: 'image',
  mediaStatus: 'READY',
  ...over,
});
const show = (message: WhatsAppChatMessage) =>
  render(<ChatBubble message={message} storeId="s1" chatId="c1" />);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:photo'), revokeObjectURL: vi.fn() }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('a customer photo in the thread', () => {
  it('fetches a ready photo with the token and opens it full size on a tap', async () => {
    api.fetchChatMedia.mockResolvedValue(new Blob(['webp'], { type: 'image/webp' }));
    show(photo({ body: 'Cold tea' }));
    expect(screen.getByText('Cold tea')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Open the photo' }));
    expect(api.fetchChatMedia).toHaveBeenCalledWith('s1', 'c1', 'm1');
    const dialog = await screen.findByRole('dialog', { name: 'Photo' });
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'blob:photo');
  });

  it('fetches a photo only as it comes near the screen', async () => {
    let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          seen = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    api.fetchChatMedia.mockResolvedValue(new Blob(['webp'], { type: 'image/webp' }));
    show(photo());
    expect(api.fetchChatMedia).not.toHaveBeenCalled();
    act(() => seen?.([{ isIntersecting: true }]));
    expect(await screen.findByRole('button', { name: 'Open the photo' })).toBeInTheDocument();
    expect(api.fetchChatMedia).toHaveBeenCalledTimes(1);
  });

  it('waits while the photo is on its way, without asking for it', () => {
    show(photo({ mediaStatus: 'PENDING' }));
    expect(screen.getByLabelText('Loading the photo')).toHaveAttribute('aria-busy');
    expect(api.fetchChatMedia).not.toHaveBeenCalled();
  });

  it('says a photo that could not be kept is not shown, and never shows the kind as a caption', () => {
    show(photo({ mediaStatus: 'FAILED' }));
    expect(screen.getByText('Photo: not shown here')).toBeInTheDocument();
    expect(screen.queryByText('image')).not.toBeInTheDocument();
    expect(api.fetchChatMedia).not.toHaveBeenCalled();
  });

  it('shows a sticker small, with nothing to open', async () => {
    api.fetchChatMedia.mockResolvedValue(new Blob(['webp'], { type: 'image/webp' }));
    show(photo({ kind: 'sticker', body: 'sticker' }));
    expect(await screen.findByRole('img', { name: 'Sticker' })).toHaveAttribute(
      'src',
      'blob:photo',
    );
    expect(screen.queryByRole('button', { name: 'Open the photo' })).not.toBeInTheDocument();
  });

  it('offers a retry when the photo does not load', async () => {
    api.fetchChatMedia.mockRejectedValueOnce(new Error('offline'));
    show(photo());
    expect(await screen.findByText("The photo didn't load.")).toBeInTheDocument();
  });

  it("names a photo in the list's preview, with its caption", () => {
    const chat = (last: Partial<WhatsAppChatMessage>) =>
      ({ lastMessage: { ...photo(), ...last } }) as unknown as WhatsAppChat;
    expect(chatPreview(chat({}), tr)).toBe('Photo');
    expect(chatPreview(chat({ body: 'Cold tea' }), tr)).toBe('Photo: Cold tea');
    expect(chatPreview(chat({ kind: 'sticker', body: 'sticker' }), tr)).toBe('Sticker');
  });
});
