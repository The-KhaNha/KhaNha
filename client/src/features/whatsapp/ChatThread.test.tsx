import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import type { WhatsAppChat, WhatsAppChatMessage } from '../../types/api';

const svc = vi.hoisted(() => ({
  sendChatReply: vi.fn(),
  releaseChat: vi.fn(),
  fetchChats: vi.fn(),
  fetchChatThread: vi.fn(),
}));
vi.mock('../../services/whatsapp', () => svc);
const thread = vi.hoisted(() => ({
  current: {
    data: null as { chat: WhatsAppChat; messages: WhatsAppChatMessage[] } | null,
    isLoading: false,
    error: null as ApiError | null,
    reload: vi.fn(),
    mutate: vi.fn(),
  },
}));
vi.mock('../../lib/useResource', () => ({ useResource: () => thread.current }));
// The reply box's photo (P16 PR 07): its upload is usePhotoUpload's, tested with it; here only its state matters.
const photo = vi.hoisted(() => ({
  current: {
    status: 'idle' as string,
    preview: null as string | null,
    uploadId: null as string | null,
    error: null as string | null,
    upload: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
  },
}));
vi.mock('../manage/usePhotoUpload', () => ({ usePhotoUpload: () => photo.current }));
const { ChatThread } = await import('./ChatThread');

const hours = (n: number) => new Date(Date.now() + n * 60 * 60 * 1000).toISOString();
const chat = (over: Partial<WhatsAppChat> = {}): WhatsAppChat => ({
  id: 'c1',
  customerName: 'Asha',
  orderId: null,
  orderToken: null,
  mode: 'STAFF',
  lastInboundAt: hours(-1),
  handedOverAt: hours(-1),
  windowClosesAt: hours(23),
  lastMessage: null,
  ...over,
});
const message = (body: string, direction: 'IN' | 'OUT' = 'IN'): WhatsAppChatMessage => ({
  id: body,
  direction,
  body,
  createdAt: hours(-1),
  pending: false,
  mediaStatus: null,
  fromBot: false,
  kind: 'text',
});

beforeEach(() => {
  vi.resetAllMocks();
  thread.current = {
    data: { chat: chat(), messages: [message('<b>Is it spicy?</b>')] },
    isLoading: false,
    error: null,
    reload: vi.fn(),
    mutate: vi.fn(),
  };
});

const el = (over: Partial<Parameters<typeof ChatThread>[0]> = {}) => (
  <MemoryRouter>
    <ChatThread
      storeId="s1"
      chatId="c1"
      chat={chat()}
      inbox
      onReplied={replied}
      onReleased={released}
      {...over}
    />
  </MemoryRouter>
);
const released = vi.fn();
const replied = vi.fn();
const open = (over: Partial<Parameters<typeof ChatThread>[0]> = {}) => render(el(over));

describe('ChatThread', () => {
  it('opens a thread whose text renders as text, and sends a reply that joins it', async () => {
    const sent = message('Yes, a little.', 'OUT');
    svc.sendChatReply.mockResolvedValue(sent);
    open();
    expect(screen.getByText('<b>Is it spicy?</b>')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: ' Yes, a little. ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(svc.sendChatReply).toHaveBeenCalledWith(
        's1',
        'c1',
        'Yes, a little.',
        expect.any(String),
        thread.current.data?.chat.handedOverAt,
      ),
    );
    await waitFor(() => expect(thread.current.mutate).toHaveBeenCalled());
    const append = vi.mocked(thread.current.mutate).mock.calls[0]![0];
    expect(append({ chat: chat(), messages: [] }).messages).toEqual([sent]);
    // The list beside the thread shows this chat's preview: it is read again.
    expect(replied).toHaveBeenCalledTimes(1);
  });

  it("marks a chat the bot has, labels the bot's replies, and takes no reply there (P16)", () => {
    const withBot = chat({ mode: 'BOT', handedOverAt: null });
    thread.current.data = {
      chat: withBot,
      messages: [
        message('menu'),
        { ...message('Welcome to Campus Cafe', 'OUT'), fromBot: true },
        // A kind the history names (its body is the WhatsApp type), never the raw type.
        { ...message('audio'), kind: 'other' },
      ],
    };
    open({ chat: withBot });
    expect(screen.getByText('Bot')).toBeInTheDocument();
    expect(screen.getByText('Welcome to Campus Cafe')).toBeInTheDocument();
    expect(screen.getByText('Voice message')).toBeInTheDocument();
    expect(screen.queryByText('audio')).not.toBeInTheDocument();
    // Never handed over: not "went back to the bot", but when a reply becomes possible.
    expect(screen.getByRole('status')).toHaveTextContent(
      'The customer is with the bot. You can reply once they tap Message the café.',
    );
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('once the 24 hours have closed, says so and takes no reply', () => {
    thread.current.data = { chat: chat({ windowClosesAt: hours(-1) }), messages: [] };
    open({ chat: chat({ windowClosesAt: hours(-1) }) });
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp will not deliver a reply/)).toBeInTheDocument();
    expect(screen.getByLabelText('Reply')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('a chat missing from the list still takes replies while its thread says STAFF', () => {
    open({ chat: undefined });
    expect(screen.queryByText('This chat went back to the bot.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'still here' } });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Hand back to the bot' })).toBeEnabled();
  });

  it.each([
    ['its thread says BOT', { chat: chat({ mode: 'BOT' }), messages: [] }, true],
    ['the inbox is switched off', null, false],
  ])(
    'when %s, says it went back to the bot and keeps the draft, unsendable',
    (_name, data, inbox) => {
      const { rerender } = open();
      fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'One moment' } });
      if (data) thread.current = { ...thread.current, data };
      rerender(el({ inbox }));
      expect(screen.getByRole('status')).toHaveTextContent('This chat went back to the bot.');
      expect(screen.getByLabelText('Reply')).toHaveValue('One moment');
      expect(screen.getByLabelText('Reply')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      const back = screen.queryByRole('button', { name: 'Hand back to the bot' });
      // A chat the bot has offers no hand back; with the inbox off it shows, dead.
      if (data) expect(back).not.toBeInTheDocument();
      else expect(back).toBeDisabled();
    },
  );

  it('a thread poll that fails keeps the messages and offers a retry', () => {
    thread.current.error = new ApiError(0, 'UNREACHABLE', 'offline');
    open();
    expect(screen.getByText('<b>Is it spicy?</b>')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(thread.current.reload).toHaveBeenCalled();
  });

  it('does not add a reply twice when a poll already holds it', async () => {
    const sent = message('Yes, a little.', 'OUT');
    svc.sendChatReply.mockResolvedValue(sent);
    open();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Yes, a little.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(thread.current.mutate).toHaveBeenCalled());
    const append = vi.mocked(thread.current.mutate).mock.calls[0]![0];
    expect(append({ chat: chat(), messages: [sent] }).messages).toEqual([sent]);
    // The poll caught it while pending: the confirmed answer replaces that copy, and a pending one never undoes it.
    expect(append({ chat: chat(), messages: [{ ...sent, pending: true }] }).messages).toEqual([
      sent,
    ]);
    const late = vi.mocked(thread.current.mutate).mock.calls[0]![0];
    expect(late({ chat: chat(), messages: [sent] }).messages[0]?.pending).toBe(false);
  });

  it("shows the server's refusal, and hands the chat back to the bot", async () => {
    svc.sendChatReply.mockRejectedValue(new ApiError(409, 'CHAT_WINDOW_CLOSED', 'Too late.'));
    svc.releaseChat.mockResolvedValue(undefined);
    open();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too late.');
    fireEvent.click(screen.getByRole('button', { name: 'Hand back to the bot' }));
    await waitFor(() =>
      expect(svc.releaseChat).toHaveBeenCalledWith(
        's1',
        'c1',
        thread.current.data?.chat.handedOverAt,
      ),
    );
    await waitFor(() => expect(released).toHaveBeenCalled());
  });

  it.each(['send', 'hand back'])(
    'on CHAT_HANDED_OVER_AGAIN after a %s, reloads the thread to show the new handover',
    async (action) => {
      const again = new ApiError(409, 'CHAT_HANDED_OVER_AGAIN', 'Asked again.');
      svc.sendChatReply.mockRejectedValue(again);
      svc.releaseChat.mockRejectedValue(again);
      open();
      if (action === 'send') {
        fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'hi' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      } else fireEvent.click(screen.getByRole('button', { name: 'Hand back to the bot' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Asked again.');
      expect(thread.current.reload).toHaveBeenCalled();
    },
  );

  it('keeps a draft on the handover it was written under; after the 409, sending again adopts the new one', async () => {
    const first = hours(-2);
    const next = hours(-0.5);
    thread.current = {
      ...thread.current,
      data: { chat: chat({ handedOverAt: first }), messages: [] },
    };
    svc.sendChatReply
      .mockRejectedValueOnce(new ApiError(409, 'CHAT_HANDED_OVER_AGAIN', 'Asked again.'))
      .mockResolvedValue(message('Sorry, here now', 'OUT'));
    const { rerender } = open();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Sorry, here now' } });
    // A poll brings the customer's new handover while the draft is open.
    thread.current = {
      ...thread.current,
      data: { chat: chat({ handedOverAt: next }), messages: [] },
    };
    rerender(el());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Asked again.');
    expect(svc.sendChatReply.mock.calls[0]?.[4]).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(2));
    expect(svc.sendChatReply.mock.calls[1]?.[4]).toBe(next);
  });

  it('after the 409, a resend that fails stays on the handover it adopted, even when a poll brings a newer one', async () => {
    const at = { a: hours(-3), b: hours(-2), c: hours(-1) };
    const showing = (handedOverAt: string) => {
      thread.current = { ...thread.current, data: { chat: chat({ handedOverAt }), messages: [] } };
    };
    showing(at.a);
    svc.sendChatReply
      .mockRejectedValueOnce(new ApiError(409, 'CHAT_HANDED_OVER_AGAIN', 'Asked again.'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockResolvedValue(message('Back soon', 'OUT'));
    const { rerender } = open();
    const send = async (calls: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(calls));
      // A failed send keeps the draft, so Send comes back; a sent one clears it.
      if (calls < 3)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    };
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Back soon' } });
    await send(1); // 409 under A
    showing(at.b);
    rerender(el());
    await send(2); // the member adopts B; the send fails
    showing(at.c);
    rerender(el());
    await send(3);
    expect(svc.sendChatReply.mock.calls.map((call) => call[4])).toEqual([at.a, at.b, at.b]);
  });

  it('sends a failed draft again under the same key, and a changed one under a new key', async () => {
    svc.sendChatReply
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockResolvedValue(message('Ready at 5', 'OUT'));
    open();
    const send = async (text: string) => {
      fireEvent.change(screen.getByLabelText('Reply'), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    };
    await send('Ready at 4');
    await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(1));
    await send('Ready at 4');
    await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(2));
    await send('Ready at 5');
    await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(3));
    const keys = svc.sendChatReply.mock.calls.map((call) => call[3] as string);
    // The same text again is the same reply (its answer may have been lost); a new text is a new reply.
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('marks a reply Meta never answered, and after REPLY_UNCONFIRMED the same text is a new send', async () => {
    thread.current = {
      ...thread.current,
      data: { chat: chat(), messages: [{ ...message('Ready at 4', 'OUT'), pending: true }] },
    };
    svc.sendChatReply
      .mockRejectedValueOnce(new ApiError(409, 'REPLY_UNCONFIRMED', 'May not have reached them.'))
      .mockResolvedValue(message('Ready at 4', 'OUT'));
    open();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
    const send = async () => {
      fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Ready at 4' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    };
    await send();
    expect(await screen.findByRole('alert')).toHaveTextContent('May not have reached them.');
    expect(thread.current.reload).toHaveBeenCalled();
    await send();
    await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(2));
    const keys = svc.sendChatReply.mock.calls.map((call) => call[3] as string);
    // Writing it again after the warning is the member's choice: a new reply, not the unconfirmed one.
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('shows a one-to-three emoji message large and bare, and other text in its bubble', () => {
    thread.current.data = {
      chat: chat(),
      messages: [message('👍🏽 🙏'), message('ok 👍'), message('1234')],
    };
    open();
    expect(screen.getByText('👍🏽 🙏')).toHaveClass('text-title');
    expect(screen.getByText('ok 👍')).not.toHaveClass('text-title');
    expect(screen.getByText('1234')).not.toHaveClass('text-title');
  });

  it('separates days, and loads earlier messages before the oldest shown', async () => {
    const day = (n: number, body: string) => ({ ...message(body), createdAt: hours(-24 * n) });
    const newest = Array.from({ length: 200 }, (_, i) => day(0, `m${i}`));
    thread.current.data = { chat: chat(), messages: newest };
    svc.fetchChatThread.mockResolvedValue({ chat: chat(), messages: [day(3, 'first of all')] });
    open();
    expect(screen.getAllByText('Today')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    expect(await screen.findByText('first of all')).toBeInTheDocument();
    expect(svc.fetchChatThread).toHaveBeenCalledWith('s1', 'c1', newest[0]?.createdAt);
    expect(screen.getByText('m0')).toBeInTheDocument();
    // A short page is the start of the history.
    expect(screen.queryByRole('button', { name: 'Load earlier' })).not.toBeInTheDocument();
  });

  it('offers nothing earlier for a short thread', () => {
    open();
    expect(screen.queryByRole('button', { name: 'Load earlier' })).not.toBeInTheDocument();
  });

  it('follows new messages unless the reader scrolled up, then offers them', () => {
    const { rerender } = open();
    const box = screen.getByTestId('chat-messages');
    Object.defineProperties(box, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 300, configurable: true },
    });
    box.scrollTop = 100;
    fireEvent.scroll(box);
    thread.current = {
      ...thread.current,
      data: { chat: chat(), messages: [message('one'), message('two')] },
    };
    rerender(el());
    expect(box.scrollTop).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'New messages' }));
    expect(box.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: 'New messages' })).not.toBeInTheDocument();
  });

  it('does not call a removed reply a new message', () => {
    const at = (n: number, body: string) => ({ ...message(body), createdAt: hours(-n) });
    thread.current.data = { chat: chat(), messages: [at(3, 'hi'), at(1, 'refused reply')] };
    const { rerender } = open();
    const box = screen.getByTestId('chat-messages');
    Object.defineProperties(box, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 300, configurable: true },
    });
    box.scrollTop = 100;
    fireEvent.scroll(box);
    thread.current = { ...thread.current, data: { chat: chat(), messages: [at(3, 'hi')] } };
    rerender(el());
    expect(screen.queryByRole('button', { name: 'New messages' })).not.toBeInTheDocument();
  });

  it('after a pause that skipped messages, offers to load what lies between', async () => {
    const at = (n: number, body: string) => ({ ...message(body), createdAt: hours(-n) });
    thread.current.data = { chat: chat(), messages: [at(9, 'before the pause')] };
    const { rerender } = open();
    const page = Array.from({ length: 200 }, (_, i) => at(2, `n${i}`));
    thread.current = { ...thread.current, data: { chat: chat(), messages: page } };
    rerender(el());
    expect(screen.queryByText('before the pause')).not.toBeInTheDocument();
    svc.fetchChatThread.mockResolvedValue({ chat: chat(), messages: [at(5, 'in between')] });
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    expect(await screen.findByText('in between')).toBeInTheDocument();
    expect(svc.fetchChatThread).toHaveBeenCalledWith('s1', 'c1', page[0]?.createdAt);
  });

  it('a failed earlier page that could not reach the server says so', async () => {
    thread.current.data = {
      chat: chat(),
      messages: Array.from({ length: 200 }, (_, i) => message(`m${i}`)),
    };
    svc.fetchChatThread.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    const failed = await screen.findByRole('alert');
    expect(failed.querySelector('.lucide-wifi-off')).toBeInTheDocument();
  });

  it('drops a message the server no longer has, and keeps the ones loaded earlier', async () => {
    const at = (n: number, body: string) => ({ ...message(body), createdAt: hours(-n) });
    thread.current.data = { chat: chat(), messages: [at(3, 'hi'), at(1, 'refused reply')] };
    const { rerender } = open();
    thread.current = { ...thread.current, data: { chat: chat(), messages: [at(3, 'hi')] } };
    rerender(el());
    expect(screen.queryByText('refused reply')).not.toBeInTheDocument();

    const page = Array.from({ length: 200 }, (_, i) => at(2, `n${i}`));
    thread.current = { ...thread.current, data: { chat: chat(), messages: page } };
    rerender(el());
    svc.fetchChatThread.mockResolvedValue({ chat: chat(), messages: [at(9, 'first of all')] });
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    await screen.findByText('first of all');
    thread.current = { ...thread.current, data: { chat: chat(), messages: page.slice(1) } };
    rerender(el());
    // A short page is the whole history, so nothing older survives it; a full one keeps the older pages.
    expect(screen.queryByText('first of all')).not.toBeInTheDocument();
  });

  it('keeps the older pages when a full first page is polled again', async () => {
    const at = (n: number, body: string) => ({ ...message(body), createdAt: hours(-n) });
    const page = Array.from({ length: 200 }, (_, i) => at(2, `n${i}`));
    thread.current.data = { chat: chat(), messages: page };
    const { rerender } = open();
    svc.fetchChatThread.mockResolvedValue({ chat: chat(), messages: [at(9, 'first of all')] });
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    await screen.findByText('first of all');
    thread.current = { ...thread.current, data: { chat: chat(), messages: [...page] } };
    rerender(el());
    expect(screen.getByText('first of all')).toBeInTheDocument();
  });

  it('announces only what arrives, never the history or an earlier page', async () => {
    const at = (n: number, body: string) => ({ ...message(body), createdAt: hours(-n) });
    const page = Array.from({ length: 200 }, (_, i) => at(2, `n${i}`));
    thread.current.data = { chat: chat(), messages: page };
    const { rerender } = open();
    const log = screen.getByRole('log');
    expect(screen.getByTestId('chat-messages')).not.toHaveAttribute('aria-live');
    svc.fetchChatThread.mockResolvedValue({ chat: chat(), messages: [at(9, 'first of all')] });
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }));
    await screen.findByText('first of all');
    expect(log).toBeEmptyDOMElement();
    thread.current = {
      ...thread.current,
      data: { chat: chat(), messages: [...page, at(0, 'just now')] },
    };
    rerender(el());
    expect(log).toHaveTextContent('just now');
    expect(log).not.toHaveTextContent('n0');
  });

  it.each([
    ['opened from the list, "All chats" goes back to it', { fromList: true }, '/list'],
    ['on a deep link, "All chats" takes the chat’s place', null, '/staff/cafe/chats'],
  ])('%s', (_name, state, path) => {
    const Where = () => <output>{useLocation().pathname}</output>;
    render(
      <MemoryRouter
        initialEntries={['/list', { pathname: '/staff/cafe/chats/c1', state }]}
        initialIndex={1}
      >
        <ChatThread
          storeId="s1"
          chatId="c1"
          inbox
          backTo="/staff/cafe/chats"
          onReplied={replied}
          onReleased={released}
        />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'All chats' }));
    expect(screen.getByText(path)).toBeInTheDocument();
  });

  describe('a photo in the reply', () => {
    const idle = { ...photo.current };
    beforeEach(() => {
      photo.current = { ...idle, upload: vi.fn(), cancel: vi.fn(), retry: vi.fn() };
    });

    it('sends a ready photo with no words, then clears it', async () => {
      photo.current = { ...photo.current, status: 'ready', preview: 'blob:p', uploadId: 'u1' };
      svc.sendChatReply.mockResolvedValue({ ...message('image', 'OUT'), kind: 'image' });
      open();
      expect(screen.getByLabelText('Caption')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() =>
        expect(svc.sendChatReply).toHaveBeenCalledWith(
          's1',
          'c1',
          '',
          expect.any(String),
          expect.anything(),
          'u1',
        ),
      );
      expect(photo.current.cancel).toHaveBeenCalled();
    });

    it('holds Send while the photo is still going up, words or not', () => {
      photo.current = { ...photo.current, status: 'sending', preview: 'blob:p' };
      open();
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Here' } });
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent('Sending the photo…');
    });

    it('offers a retry when the photo failed, and a way to take it off', () => {
      photo.current = { ...photo.current, status: 'failed', error: 'It broke.' };
      open();
      // Words alone never go out in place of the failed photo.
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Here' } });
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(photo.current.retry).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Remove the photo' }));
      expect(photo.current.cancel).toHaveBeenCalled();
    });

    it('holds Send while words typed before the photo are longer than a caption can be', () => {
      photo.current = { ...photo.current, status: 'ready', preview: 'blob:p', uploadId: 'u1' };
      open();
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'x'.repeat(1025) } });
      expect(screen.getByRole('alert')).toHaveTextContent(
        'A caption can be 1024 characters at most.',
      );
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    });

    it('offers a photo on a chat that can be answered', () => {
      open();
      expect(screen.getByRole('button', { name: 'Add a photo' })).toBeInTheDocument();
    });
  });
});
