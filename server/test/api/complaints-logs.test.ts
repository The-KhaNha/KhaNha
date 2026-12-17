// Local only: a complaint's text, and the answers to it, are in no log line (P7-B.7). Loads its own copy of the app
// whose logger keeps every line (like team-logs.test.ts).
import { once } from 'node:events';
import type { Server } from 'node:http';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type * as LoggerModule from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import { createTestUser, deleteTestStores, type TestUser } from '../setup/helpers';

const lines: Record<string, unknown>[] = [];
let server: Server;
let admin: TestUser;
let customer: TestUser;

beforeAll(async () => {
  vi.resetModules();
  vi.doMock('../../src/utils/logger', async (importOriginal) => {
    const real = await importOriginal<typeof LoggerModule>();
    const logger = pino(
      {
        level: 'debug',
        redact: { paths: real.REDACT_PATHS, censor: '[Redacted]' },
        serializers: real.LOG_SERIALIZERS,
      },
      { write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) },
    );
    return { ...real, logger };
  });
  const { createApp } = await import('../../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  [admin, customer] = await Promise.all([createTestUser('ADMIN'), createTestUser()]);
}, 60_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.doUnmock('../../src/utils/logger');
  await deleteTestStores([], [], [admin, customer]);
});

it('opening, refusing and answering one leave its words in no line', async () => {
  const words = 'A hair in the muffin, says Zubin';
  const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
  const opened = await request(server)
    .post('/api/me/complaints')
    .set(as(customer))
    .send({ kind: 'QUALITY', body: words });
  expect(opened.status).toBe(201);
  const refused = await request(server)
    .post('/api/me/complaints')
    .set(as(customer))
    .send({ kind: words, body: words });
  expect(refused.status).toBe(400);
  const { id } = opened.body.complaint;
  const answered = await request(server)
    .post(`/api/admin/complaints/${id}/resolve`)
    .set(as(admin))
    .send({ decision: 'DECLINED', note: words });
  expect(answered.status).toBe(200);

  expect(lines.map((line) => line.msg)).toEqual(
    expect.arrayContaining(['Complaint opened', 'Complaint answered']),
  );
  expect(JSON.stringify(lines)).not.toContain(words);
  await supabaseAdmin.from('domain_events').delete().eq('aggregate_id', id).throwOnError();
});
