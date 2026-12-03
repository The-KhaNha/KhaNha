import type { PushMessage, PushSender, PushTarget } from './port';

export interface FakePushSender extends PushSender {
  /** Every push it was asked to send, in order. */
  sent: { target: PushTarget; message: PushMessage; ttlSeconds: number }[];
  /** How it answers a target: `sent` unless a test says otherwise (a value, or an error to throw). */
  answer: (target: PushTarget) => 'sent' | 'gone' | Error;
}

/** For tests: records what it was asked to send and answers as told. */
export function fakePushSender(): FakePushSender {
  const fake: FakePushSender = {
    sent: [],
    answer: () => 'sent',
    async send(target, message, ttlSeconds) {
      fake.sent.push({ target, message, ttlSeconds });
      const outcome = fake.answer(target);
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
  return fake;
}
