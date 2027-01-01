import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import type { WhatsAppChat, WhatsAppChatMessage } from '../../types/api';
import type { useChats } from './useChats';

const svc = vi.hoisted(() => ({ sendChatReply: vi.fn(), releaseChat: vi.fn() }));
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
vi.mock('./useChats', () => ({ useChatThread: () => thread.current }));
const { default: WhatsAppInbox } = await import('./WhatsAppInbox');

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
const list = (over: Partial<ReturnType<typeof useChats>> = {}) =>
  ({
    data: { inbox: true, chats: [chat()], nextCursor: null },
    isLoading: false,
    error: null,
    updatedAt: 1,
    reload: vi.fn(),
    mutate: vi.fn(),
    ...over,
  }) as ReturnType<typeof useChats>;
const message = (body: string, direction: 'IN' | 'OUT' = 'IN'): WhatsAppChatMessage => ({
  id: body,
  direction,
  body,
  createdAt: hours(-1),
  pending: false,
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

describe('WhatsAppInbox', () => {
  it('lists the waiting chats by name and order token, never a number', () => {
    render(
      <WhatsAppInbox
        storeId="s1"
        chats={list({
          data: {
            nextCursor: null,
            inbox: true,
            chats: [chat({ orderToken: 'A12' }), chat({ id: 'c2', customerName: null })],
          },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: /Asha.*Order A12/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /WhatsApp customer/ })).toBeInTheDocument();
  });

  it('says when no one is waiting, shows the loading rows, and offers a retry when the list fails', () => {
    const { rerender } = render(
      <WhatsAppInbox
        storeId="s1"
        chats={list({ data: { inbox: true, chats: [], nextCursor: null } })}
      />,
    );
    expect(screen.getByText('No chats yet')).toBeInTheDocument();
    rerender(<WhatsAppInbox storeId="s1" chats={list({ data: null, isLoading: true })} />);
    expect(screen.getByLabelText('Loading chats')).toBeInTheDocument();
    const reload = vi.fn();
    rerender(
      <WhatsAppInbox
        storeId="s1"
        chats={list({ data: null, error: new ApiError(0, 'NETWORK_ERROR', 'offline'), reload })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });

  it('opens a thread whose text renders as text, and sends a reply that joins it', async () => {
    const sent = message('Yes, a little.', 'OUT');
    svc.sendChatReply.mockResolvedValue(sent);
    render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    render(
      <WhatsAppInbox
        storeId="s1"
        chats={list({ data: { inbox: true, chats: [withBot], nextCursor: null } })}
      />,
    );
    expect(screen.getByText('With the bot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    render(
      <WhatsAppInbox
        storeId="s1"
        chats={list({
          data: { inbox: true, chats: [chat({ windowClosesAt: hours(-1) })], nextCursor: null },
        })}
      />,
    );
    expect(screen.getByText('Closed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
    expect(screen.getByText(/WhatsApp will not deliver a reply/)).toBeInTheDocument();
    expect(screen.getByLabelText('Reply')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('a chat that left the 100 latest still takes replies while its thread says STAFF', () => {
    const { rerender } = render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
    rerender(
      <WhatsAppInbox
        storeId="s1"
        chats={list({ data: { inbox: true, chats: [], nextCursor: null } })}
      />,
    );
    expect(screen.queryByText('This chat went back to the bot.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'still here' } });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Hand back to the bot' })).toBeEnabled();
  });

  it.each([
    ['its thread says BOT', { chat: chat({ mode: 'BOT' }), messages: [] }, true],
    ['the inbox is switched off', null, false],
  ])(
    'when %s, says it went back to the bot and keeps the draft until closed',
    (_name, data, inbox) => {
      if (data) thread.current.data = data;
      const { rerender } = render(<WhatsAppInbox storeId="s1" chats={list()} />);
      fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
      fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'One moment' } });
      rerender(
        <WhatsAppInbox
          storeId="s1"
          chats={list({ data: { inbox, chats: [], nextCursor: null } })}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent('This chat went back to the bot.');
      expect(screen.getByLabelText('Reply')).toHaveValue('One moment');
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Hand back to the bot' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: /All chats/ }));
      expect(screen.getByText('No chats yet')).toBeInTheDocument();
    },
  );

  it('keeps the loaded list when its poll fails, with a notice and a retry', () => {
    const error = new ApiError(0, 'UNREACHABLE', 'offline');
    const reload = vi.fn();
    render(<WhatsAppInbox storeId="s1" chats={list({ error, reload })} />);
    expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });

  it('a thread poll that fails keeps the messages and offers a retry', () => {
    thread.current.error = new ApiError(0, 'UNREACHABLE', 'offline');
    render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
    expect(screen.getByText('<b>Is it spicy?</b>')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(thread.current.reload).toHaveBeenCalled();
  });

  it('does not add a reply twice when a poll already holds it', async () => {
    const sent = message('Yes, a little.', 'OUT');
    svc.sendChatReply.mockResolvedValue(sent);
    render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    const chats = list();
    render(<WhatsAppInbox storeId="s1" chats={chats} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    await waitFor(() => expect(chats.reload).toHaveBeenCalled());
  });

  it.each(['send', 'hand back'])(
    'on CHAT_HANDED_OVER_AGAIN after a %s, reloads the thread to show the new handover',
    async (action) => {
      const again = new ApiError(409, 'CHAT_HANDED_OVER_AGAIN', 'Asked again.');
      svc.sendChatReply.mockRejectedValue(again);
      svc.releaseChat.mockRejectedValue(again);
      render(<WhatsAppInbox storeId="s1" chats={list()} />);
      fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    const { rerender } = render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Sorry, here now' } });
    // A poll brings the customer's new handover while the draft is open.
    thread.current = {
      ...thread.current,
      data: { chat: chat({ handedOverAt: next }), messages: [] },
    };
    rerender(<WhatsAppInbox storeId="s1" chats={list()} />);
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
    const { rerender } = render(<WhatsAppInbox storeId="s1" chats={list()} />);
    const send = async (calls: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(svc.sendChatReply).toHaveBeenCalledTimes(calls));
      // A failed send keeps the draft, so Send comes back; a sent one clears it.
      if (calls < 3)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    };
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Back soon' } });
    await send(1); // 409 under A
    showing(at.b);
    rerender(<WhatsAppInbox storeId="s1" chats={list()} />);
    await send(2); // the member adopts B; the send fails
    showing(at.c);
    rerender(<WhatsAppInbox storeId="s1" chats={list()} />);
    await send(3);
    expect(svc.sendChatReply.mock.calls.map((call) => call[4])).toEqual([at.a, at.b, at.b]);
  });

  it('sends a failed draft again under the same key, and a changed one under a new key', async () => {
    svc.sendChatReply
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockResolvedValue(message('Ready at 5', 'OUT'));
    render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
    render(<WhatsAppInbox storeId="s1" chats={list()} />);
    fireEvent.click(screen.getByRole('button', { name: /Asha/ }));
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
});
