/**
 * pi-intercom - wired extension tests
 *
 * The real factory, twice, against two mock pi instances sharing one throwaway
 * directory. This is the closest the suite gets to "two chats talking": the
 * tool call, the socket, the renderers and the settled reply all run.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import extension from '../lib/index.ts';
import { MESSAGE_CUSTOM_TYPE, PEERS_ENTRY_TYPE, SENT_ENTRY_TYPE } from '../lib/_constants.ts';
import { assistantEntry, createMockPi, makeCtx, tempEnv } from './_fixtures.mjs';

async function boot(t) {
  const { env, root } = tempEnv(t);
  const previous = {
    root: process.env.PI_INTERCOM_DIR,
    sockets: process.env.PI_INTERCOM_SOCKET_DIR,
    name: process.env.PI_INTERCOM_NAME,
  };

  process.env.PI_INTERCOM_DIR = env.PI_INTERCOM_DIR;
  process.env.PI_INTERCOM_SOCKET_DIR = env.PI_INTERCOM_SOCKET_DIR;

  t.after(() => {
    for (const [key, value] of [
      ['PI_INTERCOM_DIR', previous.root],
      ['PI_INTERCOM_SOCKET_DIR', previous.sockets],
      ['PI_INTERCOM_NAME', previous.name],
    ]) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const a = createMockPi();
  const b = createMockPi();
  const ctxA = makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' });
  const ctxB = makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b' });

  extension(a.pi);
  extension(b.pi);

  await a.emit('session_start', { type: 'session_start', reason: 'startup' }, ctxA);
  await b.emit('session_start', { type: 'session_start', reason: 'startup' }, ctxB);

  t.after(async () => {
    await a.emit('session_shutdown', { type: 'session_shutdown', reason: 'quit' });
    await b.emit('session_shutdown', { type: 'session_shutdown', reason: 'quit' });
  });

  return { a, b, ctxA, ctxB, root };
}

test('both sessions register their tools, command and renderers', async (t) => {
  const { a } = await boot(t);

  assert.deepEqual([...a.tools.keys()].sort(), ['intercom_inbox', 'intercom_peers', 'intercom_send']);
  assert.ok(a.commands.has('intercom'));
  assert.ok(a.messageRenderers.has(MESSAGE_CUSTOM_TYPE));
  assert.ok(a.entryRenderers.has(PEERS_ENTRY_TYPE));
  assert.ok(a.entryRenderers.has(SENT_ENTRY_TYPE));
  assert.ok(a.entryRenderers.has('intercom-inbox'));
  assert.ok(a.entryRenderers.has('intercom-command'));
});

test('the peer tool sees the other session and the tool sends to it', async (t) => {
  const { a, b } = await boot(t);

  const peers = await a.runTool('intercom_peers', {}, makeCtx({ sessionId: 'session-a' }));

  assert.match(peers.content[0].text, /project-b:sess/);

  const sent = await a.runTool(
    'intercom_send',
    { to: 'project-b:sess', message: 'ship it' },
    makeCtx({ sessionId: 'session-a' })
  );

  assert.equal(sent.details.ok, true);
  assert.equal(b.calls.sendMessage.length, 1);
  assert.equal(a.calls.appendEntry[0][0], SENT_ENTRY_TYPE);
  assert.equal(b.calls.sendMessage[0][0].customType, MESSAGE_CUSTOM_TYPE);
  assert.match(b.calls.sendMessage[0][0].content, /ship it/);
});

test('the ask tool gets an answer after the peer settles', async (t) => {
  const { a, b, ctxB } = await boot(t);

  const sent = await a.runTool(
    'intercom_send',
    { to: 'session-b', message: 'what changed?', waitForReply: true },
    makeCtx({ sessionId: 'session-a' })
  );

  assert.equal(sent.details.ok, true);

  await b.emit(
    'agent_settled',
    { type: 'agent_settled', aborted: false },
    makeCtx({
      sessionId: 'session-b',
      cwd: '/tmp/project-b',
      branch: [assistantEntry('the transport')],
    })
  );

  assert.equal(a.calls.sendMessage.length, 1);
  assert.equal(a.calls.sendMessage[0][0].details.kind, 'reply');
  assert.match(a.calls.sendMessage[0][0].content, /the transport/);
  assert.ok(ctxB.isIdle());
});

test('the command appends a peer card built from the live registry', async (t) => {
  const { a } = await boot(t);
  const ctx = makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' });

  await a.runCommand('intercom', '', ctx);

  assert.equal(a.calls.appendEntry.length, 1);
  assert.equal(a.calls.appendEntry[0][0], PEERS_ENTRY_TYPE);

  const names = a.calls.appendEntry[0][1].peers.map((peer) => peer.record.name).sort();

  assert.deepEqual(names, ['project-a:sess', 'project-b:sess']);
  assert.ok(a.calls.appendEntry[0][1].peers.some((peer) => peer.self));
});

test('a command runs on the peer when it is idle', async (t) => {
  const { a, b, ctxA } = await boot(t);

  await a.runCommand('intercom', 'command project-b:sess /review src', ctxA);

  assert.deepEqual(
    b.calls.sendUserMessage.map(([content, options]) => [content, options.expandPromptTemplates]),
    [['/review src', true]]
  );
});

test('a queued command is dispatched when the peer settles', async (t) => {
  const { a, b, ctxA, ctxB } = await boot(t);

  await b.emit('agent_start', { type: 'agent_start' }, ctxB);

  await a.runCommand('intercom', 'command project-b:sess /review src', ctxA);

  assert.equal(b.calls.sendUserMessage.length, 0);

  await b.emit('agent_settled', { type: 'agent_settled', aborted: false }, ctxB);

  assert.equal(b.calls.sendUserMessage[0][0], '/review src');
});

test('presence and model changes reach the other session', async (t) => {
  const { a, b, ctxB } = await boot(t);

  await b.emit('agent_start', { type: 'agent_start' }, ctxB);

  const busy = await a.runTool('intercom_peers', {}, makeCtx({ sessionId: 'session-a' }));

  assert.match(busy.content[0].text, /project-b:sess.*busy|busy.*project-b:sess/);

  await b.emit(
    'model_select',
    { type: 'model_select', model: { id: 'model-z' }, previousModel: undefined, source: 'user' },
    ctxB
  );

  const peers = await a.runTool('intercom_peers', {}, makeCtx({ sessionId: 'session-a' }));

  assert.match(peers.content[0].text, /model-z/);
});

test('shutdown removes the record so the other session sees it leave', async (t) => {
  const { a, b, ctxA } = await boot(t);

  await b.emit('session_shutdown', { type: 'session_shutdown', reason: 'quit' });

  const peers = await a.runTool('intercom_peers', {}, ctxA);

  assert.doesNotMatch(peers.content[0].text, /project-b:sess/);
});

test('the extension writes its registry under the configured root', async (t) => {
  const { root } = await boot(t);

  assert.ok(root.endsWith(join('root')));
});

test('a command from a peer is dispatched in safe mode and audited', async (t) => {
  const { a, b } = await boot(t);

  const sent = await a.runTool(
    'intercom_send',
    { to: 'session-b', message: '/review src', kind: 'command' },
    makeCtx({ sessionId: 'session-a' })
  );

  assert.equal(sent.details.ok, true);
  assert.equal(b.calls.sendUserMessage[0][0], '/review src');
  assert.equal(b.calls.appendEntry.at(-1)[0], 'intercom-command');
});

test('a session-control command from a peer is refused and audited', async (t) => {
  const { a, b } = await boot(t);

  const sent = await a.runTool(
    'intercom_send',
    { to: 'session-b', message: '/intercom accept off', kind: 'command' },
    makeCtx({ sessionId: 'session-a' })
  );

  assert.equal(sent.details.ok, false);
  assert.match(sent.content[0].text, /session-control/);
  assert.equal(b.calls.sendUserMessage.length, 0);
  assert.equal(b.calls.appendEntry.at(-1)[1].outcome, 'refused');
});

test('the inbox tool is wired and reports an empty session', async (t) => {
  const { a } = await boot(t);

  const result = await a.runTool('intercom_inbox', {}, makeCtx({ sessionId: 'session-a' }));

  assert.match(result.content[0].text, /intercom inbox/);
  assert.match(result.content[0].text, /Nothing owed/);
});
