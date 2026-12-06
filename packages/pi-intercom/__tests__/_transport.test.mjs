/**
 * pi-intercom - transport tests
 *
 * Real sockets in a throwaway directory. These cover the failure modes a peer
 * can trigger: a truncated frame, an oversized frame, garbage JSON, and a
 * receiver that answers with an error.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { createConnection } from 'node:net';

import { createEnvelope } from '../lib/_protocol.ts';
import { sendEnvelope, startServer } from '../lib/_transport.ts';
import { tempEnv } from './_fixtures.mjs';

const identity = { id: 'sender', name: 'sender', cwd: '/tmp/sender', pid: process.pid };

function envelopeFor(text = 'hello') {
  return createEnvelope({ from: identity, text });
}

async function start(t, handler = () => ({ ok: true })) {
  const { sockets } = tempEnv(t);
  const received = [];
  const server = await startServer({
    socketPath: join(sockets, 'endpoint.sock'),
    onEnvelope: (envelope) => {
      received.push(envelope);

      return handler(envelope);
    },
  });

  t.after(() => server.close());

  return { server, received, socketPath: server.socketPath };
}

test('a valid envelope reaches the handler and is acknowledged', async (t) => {
  const { received, socketPath } = await start(t);
  const envelope = envelopeFor('round trip');

  const ack = await sendEnvelope({ socketPath, envelope });

  assert.equal(ack.ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].id, envelope.id);
  assert.equal(received[0].text, 'round trip');
});

test('an error ack from the handler is returned to the sender', async (t) => {
  const { socketPath } = await start(t, () => ({ ok: false, error: 'not accepting' }));

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor() });

  assert.equal(ack.ok, false);
  assert.equal(ack.error, 'not accepting');
});

test('a queued ack keeps its flag', async (t) => {
  const { socketPath } = await start(t, () => ({ ok: true, queued: true }));

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor() });

  assert.equal(ack.ok, true);
  assert.equal(ack.queued, true);
});

test('a handler that throws becomes an error ack, not a dropped connection', async (t) => {
  const { socketPath } = await start(t, () => {
    throw new Error('boom');
  });

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor() });

  assert.equal(ack.ok, false);
  assert.equal(ack.error, 'boom');
});

test('garbage JSON is refused before it reaches the handler', async (t) => {
  const { socketPath, received } = await start(t);
  const { createConnection } = await import('node:net');

  const ack = await new Promise((resolve) => {
    const socket = createConnection({ path: socketPath });
    let buffer = '';

    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write('definitely not json\n'));
    socket.on('data', (chunk) => {
      buffer += chunk;
    });
    socket.on('close', () => resolve(JSON.parse(buffer)));
  });

  assert.equal(ack.ok, false);
  assert.match(ack.error, /not valid JSON/);
  assert.equal(received.length, 0);
});

test('an oversized frame is refused and the handler never runs', async (t) => {
  const { sockets } = tempEnv(t);
  const socketPath = join(sockets, 'small.sock');
  const received = [];
  const server = await startServer({
    socketPath,
    maxBytes: 512,
    onEnvelope: (envelope) => {
      received.push(envelope);

      return { ok: true };
    },
  });

  t.after(() => server.close());

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor('y'.repeat(2000)), maxBytes: 4096 });

  assert.equal(ack.ok, false);
  assert.match(ack.error, /exceeds 512 bytes/);
  assert.equal(received.length, 0);
});

test('sending to an endpoint that is not there fails without throwing', async (t) => {
  const { sockets } = tempEnv(t);

  const ack = await sendEnvelope({ socketPath: join(sockets, 'missing.sock'), envelope: envelopeFor() });

  assert.equal(ack.ok, false);
  assert.ok(ack.error);
});

test('closing removes the socket file and stops accepting', async (t) => {
  const { sockets } = tempEnv(t);
  const socketPath = join(sockets, 'closing.sock');
  const server = await startServer({ socketPath, onEnvelope: () => ({ ok: true }) });

  assert.equal(existsSync(socketPath), true);

  await server.close();

  assert.equal(existsSync(socketPath), false);

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor() });

  assert.equal(ack.ok, false);
});

test('two sends in sequence both arrive', async (t) => {
  const { received, socketPath } = await start(t);

  await sendEnvelope({ socketPath, envelope: envelopeFor('one') });
  await sendEnvelope({ socketPath, envelope: envelopeFor('two') });

  assert.deepEqual(
    received.map((envelope) => envelope.text),
    ['one', 'two']
  );
});

test('a second endpoint on the same path is refused instead of stealing it', async (t) => {
  const { sockets } = tempEnv(t);
  const socketPath = join(sockets, 'owned.sock');
  const first = await startServer({ socketPath, onEnvelope: () => ({ ok: true }) });

  t.after(() => first.close());

  await assert.rejects(() => startServer({ socketPath, onEnvelope: () => ({ ok: true }) }), /already listening/);

  const ack = await sendEnvelope({ socketPath, envelope: envelopeFor('still mine') });

  assert.equal(ack.ok, true);
});

test('closing does not wait for a client that never writes', async (t) => {
  const { sockets } = tempEnv(t);
  const socketPath = join(sockets, 'idle.sock');
  const server = await startServer({ socketPath, onEnvelope: () => ({ ok: true }) });
  const idle = createConnection({ path: socketPath });

  await new Promise((resolve) => idle.on('connect', resolve));

  const startedAt = Date.now();

  await server.close();

  assert.ok(Date.now() - startedAt < 1000, 'close must not wait for the idle timeout');
  idle.destroy();
});

test('a symlinked per-user socket parent is refused', async (t) => {
  const { base } = tempEnv(t);
  const real = join(base, 'real');
  const link = join(base, 'pi-intercom-symlink');
  const { mkdirSync, symlinkSync } = await import('node:fs');

  mkdirSync(real, { recursive: true });
  mkdirSync(join(real, 'r1'), { recursive: true });
  symlinkSync(real, link);

  await assert.rejects(
    () => startServer({ socketPath: join(link, 'r1', 's.sock'), onEnvelope: () => ({ ok: true }) }),
    /symlink/
  );
});
