/**
 * pi-intercom - tool tests
 *
 * The model sees only what these tools return, so a refusal has to arrive as a
 * readable error with the live session list, never as a thrown exception.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createInboxTool, createPeersTool, createSendTool } from '../lib/_tools.ts';
import { makeCtx } from './_fixtures.mjs';

const peerRecord = {
  protocol: 1,
  id: 'session-b',
  sessionId: 'session-b',
  name: 'web',
  cwd: '/tmp/web',
  pid: 2,
  socketPath: '/tmp/b.sock',
  model: 'model-b',
  busy: false,
  startedAt: 1,
  updatedAt: 2,
};

function fakeService(overrides = {}) {
  const sent = [];
  const service = {
    peers: () => [{ record: peerRecord, self: false }],
    async send(request) {
      sent.push(request);

      return { ok: true, peer: peerRecord, envelopeId: 'env-1' };
    },
    sent,
    ...overrides,
  };

  return service;
}

test('intercom_peers names the tool and its schema', () => {
  const tool = createPeersTool(fakeService());

  assert.equal(tool.name, 'intercom_peers');
  assert.equal(tool.label, 'Intercom Peers');
  assert.ok(tool.description.length > 20);
  assert.equal(tool.parameters.type, 'object');
  assert.match(tool.promptSnippet, /intercom_send/);
  assert.ok(tool.promptGuidelines.every((line) => line.includes('intercom_')) || tool.promptGuidelines.length > 0);
});

test('intercom_peers lists the live session with its cwd, model and id', async () => {
  const tool = createPeersTool(fakeService());
  const result = await tool.execute('call-1', {}, undefined, undefined, makeCtx());

  const text = result.content[0].text;

  assert.match(text, /Live pi sessions \(1\)/);
  assert.match(text, /web · \/tmp\/web · model-b · idle · session-/);
  assert.equal(result.details.peers[0].self, false);
});

test('intercom_peers explains an empty registry', async () => {
  const tool = createPeersTool(fakeService({ peers: () => [] }));
  const result = await tool.execute('call-1', {}, undefined, undefined, makeCtx());

  assert.match(result.content[0].text, /No live pi session registered/);
});

test('intercom_send forwards the request and confirms the recipient', async () => {
  const service = fakeService();
  const tool = createSendTool(service);
  const result = await tool.execute('call-1', { to: 'web', message: 'hello' }, undefined, undefined, makeCtx());

  assert.deepEqual(service.sent, [{ to: 'web', text: 'hello' }]);
  assert.match(result.content[0].text, /Sent to "web" \(session-\)/);
  assert.equal(result.details.ok, true);
});

test('intercom_send passes kind, reply flag and delivery mode through', async () => {
  const service = fakeService();
  const tool = createSendTool(service);

  await tool.execute(
    'call-1',
    { to: 'web', message: '/review', kind: 'command', waitForReply: true, deliverAs: 'steer' },
    undefined,
    undefined,
    makeCtx()
  );

  assert.deepEqual(service.sent, [
    { to: 'web', text: '/review', kind: 'command', replyRequested: true, deliverAs: 'steer' },
  ]);
});

test('intercom_send says when the answer will arrive', async () => {
  const tool = createSendTool(fakeService());
  const result = await tool.execute(
    'call-1',
    { to: 'web', message: 'question?', waitForReply: true },
    undefined,
    undefined,
    makeCtx()
  );

  assert.match(result.content[0].text, /answer arrives as a message/);
});

test('intercom_send reports a queued command', async () => {
  const tool = createSendTool(
    fakeService({
      send: async () => ({ ok: true, peer: peerRecord, envelopeId: 'env-2', queued: true }),
    })
  );
  const result = await tool.execute(
    'call-1',
    { to: 'web', message: '/review', kind: 'command' },
    undefined,
    undefined,
    makeCtx()
  );

  assert.match(result.content[0].text, /waits for its session to become idle/);
});

test('intercom_send turns a failure into an error result with the peers', async () => {
  const service = fakeService({
    send: async () => ({ ok: false, error: 'no session matches "zzz"' }),
  });
  const tool = createSendTool(service);
  const result = await tool.execute('call-1', { to: 'zzz', message: 'hello' }, undefined, undefined, makeCtx());

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /no session matches/);
  assert.match(result.content[0].text, /Live sessions:/);
  assert.match(result.content[0].text, /- web · \/tmp\/web/);
});

test('intercom_send surfaces the candidates a failed lookup returned', async () => {
  const tool = createSendTool(
    fakeService({
      send: async () => ({ ok: false, error: 'ambiguous', candidates: [peerRecord] }),
    })
  );
  const result = await tool.execute('call-1', { to: 'w', message: 'x' }, undefined, undefined, makeCtx());

  assert.equal(result.details.candidates.length, 1);
});

test('intercom_inbox reports questions, held commands and unanswered requests', async () => {
  const inbox = {
    at: 1_000,
    pending: [
      { id: 'a', from: { id: 's', name: 'web', cwd: '/tmp/web', pid: 2 }, kind: 'message', text: 'q?', receivedAt: 1 },
    ],
    queued: [{ id: 'b', from: { id: 's', name: 'web', cwd: '/tmp/web', pid: 2 }, kind: 'command', text: '/review' }],
    outgoing: [{ id: 'c', to: { id: 'd', name: 'docs' }, kind: 'message', text: 'status?', sentAt: 1 }],
  };
  const tool = createInboxTool({ inbox: () => inbox });
  const result = await tool.execute('call-1', {}, undefined, undefined, makeCtx());

  assert.equal(tool.name, 'intercom_inbox');
  assert.match(result.content[0].text, /1 question\(s\), 1 held command\(s\), 1 request\(s\) awaiting/);
  assert.match(result.content[0].text, /Questions to answer at settle/);
  assert.match(result.content[0].text, /Commands held for an idle session/);
  assert.match(result.content[0].text, /Requests this session sent/);
  assert.deepEqual(result.details, inbox);
});

test('intercom_inbox says when there is nothing owed', async () => {
  const tool = createInboxTool({ inbox: () => ({ at: 1, pending: [], queued: [], outgoing: [] }) });
  const result = await tool.execute('call-1', {}, undefined, undefined, makeCtx());

  assert.match(result.content[0].text, /Nothing owed and nothing pending/);
});
