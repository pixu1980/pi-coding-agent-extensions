/**
 * pi-intercom - service tests
 *
 * Two real services, two real sockets, one throwaway directory. This is the
 * behaviour the extension exists for: send, refuse, queue, and answer.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { peerFile } from '../lib/_paths.ts';
import { createEnvelope } from '../lib/_protocol.ts';
import { saveSettings } from '../lib/_settings.ts';
import { IntercomService } from '../lib/_service.ts';
import { assistantEntry, createMockPi, makeCtx, registerFakePeer, tempEnv } from './_fixtures.mjs';

async function makePair(t, { idle = true, sessionName } = {}) {
  const { env } = tempEnv(t);
  const a = createMockPi();
  const b = createMockPi();
  const serviceA = new IntercomService({ pi: a.pi, env });
  const serviceB = new IntercomService({ pi: b.pi, env });

  if (sessionName) {
    a.state.sessionName = sessionName;
  }
  const ctxA = makeCtx({
    sessionId: 'session-a',
    cwd: '/tmp/project-a',
    idle,
    ...(sessionName ? { sessionName } : {}),
  });
  const ctxB = makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', idle });

  await serviceA.start(ctxA);
  await serviceB.start(ctxB);

  t.after(async () => {
    await serviceA.stop();
    await serviceB.stop();
  });

  return { serviceA, serviceB, a, b, ctxA, ctxB, env };
}

test('start registers the session and derives a name from the directory', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  assert.equal(serviceA.identity.name, 'project-a:sess');
  assert.equal(serviceB.identity.name, 'project-b:sess');
  assert.match(serviceA.identity.socketPath, /\.sock$/);
});

test('peers lists both sessions and flags the local one', async (t) => {
  const { serviceA } = await makePair(t);
  const peers = serviceA.peers();

  assert.equal(peers.length, 2);
  assert.deepEqual(
    peers.filter((peer) => peer.self).map((peer) => peer.record.id),
    ['session-a']
  );
});

test('a message is delivered to the peer as a custom message', async (t) => {
  const { serviceA, b } = await makePair(t);

  const result = await serviceA.send({ to: 'project-b:sess', text: 'hello there' });

  assert.equal(result.ok, true);
  assert.equal(result.peer.id, 'session-b');
  assert.equal(b.calls.sendMessage.length, 1);

  const [message, options] = b.calls.sendMessage[0];

  assert.equal(message.customType, 'intercom-message');
  assert.match(message.content, /Message from "project-a:sess"/);
  assert.match(message.content, /hello there$/);
  assert.equal(options.triggerTurn, true);
  assert.equal(options.deliverAs, undefined);
});

test('the same envelope delivered twice is stored once', async (t) => {
  const { serviceB, b } = await makePair(t);
  const envelope = createEnvelope({
    from: { id: 'session-a', name: 'project-a:sess', cwd: '/tmp/project-a', pid: process.pid },
    text: 'exactly once',
  });

  const [first, second] = await Promise.all([serviceB.handleInbound(envelope), serviceB.handleInbound(envelope)]);

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(b.calls.sendMessage.length, 1);
});

test('a session that refuses messages turns the send into an error', async (t) => {
  const { serviceA, serviceB, b } = await makePair(t);

  assert.deepEqual(serviceB.setAccept(false), { ok: true });

  const result = await serviceA.send({ to: 'project-b:sess', text: 'anyone?' });

  assert.equal(result.ok, false);
  assert.match(result.error, /does not accept/);
  assert.equal(b.calls.sendMessage.length, 0);
});

test('a message cannot be sent to the session itself', async (t) => {
  const { serviceA } = await makePair(t);

  const result = await serviceA.send({ to: 'project-a:sess', text: 'me' });

  assert.equal(result.ok, false);
  assert.match(result.error, /no session matches/);
});

test('an ambiguous recipient returns the candidates instead of guessing', async (t) => {
  const { serviceA, serviceB, env } = await makePair(t);
  const twin = new IntercomService({ pi: createMockPi().pi, env });
  const ctxTwin = makeCtx({ sessionId: 'session-c', cwd: '/tmp/project-b' });

  await twin.start(ctxTwin);
  t.after(async () => {
    await twin.stop();
  });

  const result = await serviceA.send({ to: 'project-b:sess', text: 'anyone?' });

  assert.equal(result.ok, false);
  assert.match(result.error, /matches 2 sessions/);
  assert.equal(result.candidates.length, 2);
  assert.ok(serviceB.identity);
});

test('an empty text is refused before a connection is made', async (t) => {
  const { serviceA, b } = await makePair(t);

  const result = await serviceA.send({ to: 'project-b:sess', text: '   ' });

  assert.equal(result.ok, false);
  assert.match(result.error, /empty/);
  assert.equal(b.calls.sendMessage.length, 0);
});

test('a steer request reaches a streaming peer as a steer', async (t) => {
  const { serviceA, serviceB, b } = await makePair(t);

  serviceB.setBusy(true);

  const result = await serviceA.send({ to: 'project-b:sess', text: 'interrupt', deliverAs: 'steer' });

  assert.equal(result.ok, true);
  assert.equal(b.calls.sendMessage[0][1].deliverAs, 'steer');
});

test('a command waits for an idle session and then runs', async (t) => {
  const { serviceA, serviceB, b } = await makePair(t);

  serviceB.setBusy(true);

  const result = await serviceA.send({ to: 'project-b:sess', text: '/review src', kind: 'command' });

  assert.equal(result.ok, true);
  assert.equal(result.queued, true);
  assert.equal(b.calls.sendUserMessage.length, 0);
  assert.equal(serviceB.queuedCommands, 1);

  await serviceB.onSettled(makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [] }), false);

  assert.deepEqual(
    b.calls.sendUserMessage.map(([content]) => content),
    ['/review src']
  );
  assert.equal(serviceB.queuedCommands, 0);
});

test('a queued command is answered by the run it starts, not the run that held it', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  serviceB.setBusy(true);

  const result = await serviceA.send({
    to: 'project-b:sess',
    text: '/review src',
    kind: 'command',
    replyRequested: true,
  });

  assert.equal(result.queued, true);

  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('stale answer')] }),
    false
  );

  assert.equal(a.calls.sendMessage.length, 0);
  assert.equal(serviceB.pendingReplies, 1);

  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('fresh answer')] }),
    false
  );

  assert.equal(a.calls.sendMessage.length, 1);
  assert.match(a.calls.sendMessage[0][0].content, /fresh answer/);
});

test('a refused envelope is not delivered twice on retry', async (t) => {
  const { serviceB, b } = await makePair(t);
  const envelope = createEnvelope({
    from: { id: 'session-a', name: 'project-a:sess', cwd: '/tmp/project-a', pid: process.pid },
    text: 'retry me',
  });

  serviceB.setAccept(false);

  const first = await serviceB.handleInbound(envelope);
  const second = await serviceB.handleInbound(envelope);

  assert.equal(first.ok, false);
  assert.equal(second.ok, false);
  assert.equal(second.error, first.error);
  assert.equal(b.calls.sendMessage.length, 0);
});

test('a request is answered with the last assistant text when the session settles', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  const result = await serviceA.send({ to: 'project-b:sess', text: 'what is 2+2?', replyRequested: true });

  assert.equal(result.ok, true);

  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('4')] }),
    false
  );

  assert.equal(a.calls.sendMessage.length, 1);

  const [message] = a.calls.sendMessage[0];

  assert.equal(message.details.kind, 'reply');
  assert.equal(message.details.status, 'ok');
  assert.equal(message.details.replyTo, result.envelopeId);
  assert.match(message.content, /Reply from "project-b:sess"/);
  assert.match(message.content, /4$/);
});

test('an aborted run answers with the aborted status', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  await serviceA.send({ to: 'project-b:sess', text: 'do it', replyRequested: true });
  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('partial')] }),
    true
  );

  assert.equal(a.calls.sendMessage[0][0].details.status, 'aborted');
});

test('a request with no assistant text still answers', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  await serviceA.send({ to: 'project-b:sess', text: 'anything?', replyRequested: true });
  await serviceB.onSettled(makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [] }), false);

  assert.match(a.calls.sendMessage[0][0].content, /produced no text/);
});

test('a plain message leaves no debt to answer', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  await serviceA.send({ to: 'project-b:sess', text: 'fyi' });
  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('ok')] }),
    false
  );

  assert.equal(a.calls.sendMessage.length, 0);
});

test('the environment can pin acceptance against a command', async (t) => {
  const { env } = tempEnv(t);
  const pinned = { ...env, PI_INTERCOM_ACCEPT: 'off' };
  const service = new IntercomService({ pi: createMockPi().pi, env: pinned });

  await service.start(makeCtx({ sessionId: 'session-pinned', cwd: '/tmp/pinned' }));
  t.after(async () => {
    await service.stop();
  });

  assert.equal(service.settings.accept, false);
  assert.deepEqual(service.setAccept(true), {
    ok: false,
    reason: 'PI_INTERCOM_ACCEPT pins acceptance to off for this session',
  });
  assert.equal(service.settings.accept, false);
});

test('a sender is rate limited after its budget for the window', async (t) => {
  const { env } = tempEnv(t);
  let clock = 1000;
  const service = new IntercomService({
    pi: createMockPi().pi,
    env,
    now: () => clock,
    rateLimit: { max: 2, windowMs: 1000 },
  });

  await service.start(makeCtx({ sessionId: 'session-rate', cwd: '/tmp/rate' }));
  registerFakePeer(env.PI_INTERCOM_DIR, { updatedAt: clock });
  t.after(async () => {
    await service.stop();
  });

  const sender = { id: 'session-sender', name: 'sender', cwd: '/tmp/sender', pid: process.pid };
  const send = () => service.handleInbound(createEnvelope({ from: sender, text: 'again' }));

  assert.equal((await send()).ok, true);
  assert.equal((await send()).ok, true);

  const refused = await send();

  assert.equal(refused.ok, false);
  assert.match(refused.error, /too many messages/);

  clock += 1500;
  assert.equal((await send()).ok, true);
});

test('an outbound envelope leaves a card in the sender transcript', async (t) => {
  const { serviceA, a } = await makePair(t);

  const result = await serviceA.send({ to: 'project-b:sess', text: 'for the record' });

  assert.equal(result.ok, true);
  assert.equal(a.calls.appendEntry.length, 1);

  const [type, details] = a.calls.appendEntry[0];

  assert.equal(type, 'intercom-sent');
  assert.equal(details.to.name, 'project-b:sess');
  assert.equal(details.kind, 'message');
  assert.equal(details.text, 'for the record');
  assert.equal(details.queued, false);
  assert.equal(details.envelopeId, result.envelopeId);
});

test('a failed send leaves no card', async (t) => {
  const { serviceA, a } = await makePair(t);

  await serviceA.send({ to: 'nobody', text: 'hello' });

  assert.equal(a.calls.appendEntry.length, 0);
});

test('Windows is refused before an endpoint is bound', async (t) => {
  const { env } = tempEnv(t);
  const pi = createMockPi();
  const notifications = [];
  const service = new IntercomService({ pi: pi.pi, env, platform: 'win32' });
  const ctx = makeCtx({ sessionId: 'session-win', cwd: '/tmp/win', notifications });

  await service.start(ctx);

  assert.equal(service.identity, undefined);
  assert.deepEqual(pi.calls.appendEntry, []);
  assert.match(notifications.at(-1)[0], /Windows is not supported/);
});

test('a peer that is gone is pruned instead of retried forever', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  await serviceB.stop();

  const result = await serviceA.send({ to: 'session-b', text: 'hello?' });

  assert.equal(result.ok, false);
  assert.equal(serviceA.peers().length, 1);
});

test('stopping removes the record and rejects later inbound work', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  await serviceA.stop();
  await serviceA.stop();

  assert.equal(serviceB.peers().length, 1);

  const ack = await serviceA.handleInbound(
    createEnvelope({ from: { id: 'session-b', name: 'b', cwd: '/tmp/b', pid: 1 }, text: 'late' })
  );

  assert.equal(ack.ok, false);
});

test('refreshName reads a renamed session', async (t) => {
  const { serviceA, a, ctxA } = await makePair(t, { sessionName: 'original' });

  assert.equal(serviceA.identity.name, 'original');

  a.state.sessionName = 'renamed';
  serviceA.refreshName(ctxA);

  assert.equal(serviceA.identity.name, 'renamed');
});

test('setName refuses an empty name and keeps the old one', async (t) => {
  const { serviceA, a } = await makePair(t);

  const before = serviceA.identity.name;

  assert.equal(serviceA.setName('   ').ok, false);
  assert.equal(serviceA.identity.name, before);
  assert.deepEqual(serviceA.setName('api'), { ok: true });
  assert.equal(serviceA.identity.name, 'api');
  assert.deepEqual(a.calls.setSessionName, ['api']);
});

test('a name set with /intercom name becomes the pi session name', async (t) => {
  const { serviceA, serviceB, ctxA } = await makePair(t);

  serviceA.setName('alpha');
  serviceA.refreshName(ctxA);

  assert.equal(serviceB.peers().find((peer) => peer.record.id === 'session-a')?.record.name, 'alpha');
});

test('a persisted name is not inherited: the name comes from the session', async (t) => {
  const { env } = tempEnv(t);

  saveSettings(env.PI_INTERCOM_DIR, { accept: true });
  writeFileSync(join(env.PI_INTERCOM_DIR, 'settings.json'), JSON.stringify({ name: 'shared', accept: true }));

  const pi = createMockPi();
  const service = new IntercomService({ pi: pi.pi, env });

  await service.start(makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' }));

  t.after(async () => {
    await service.stop();
  });

  assert.equal(service.identity.name, 'project-a:sess');
});

test('PI_INTERCOM_NAME pins the name against /intercom name', async (t) => {
  const { env } = tempEnv(t);
  const pi = createMockPi();
  const service = new IntercomService({ pi: pi.pi, env: { ...env, PI_INTERCOM_NAME: 'pinned' } });

  await service.start(makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a', sessionName: 'from-name' }));

  t.after(async () => {
    await service.stop();
  });

  assert.equal(service.identity.name, 'pinned');
  assert.deepEqual(service.setName('other'), {
    ok: false,
    reason: 'PI_INTERCOM_NAME pins the name to "pinned" for this session',
  });
  assert.equal(service.identity.name, 'pinned');
  assert.deepEqual(pi.calls.setSessionName, []);
});

test('statusLines names the session, its endpoint and its counters', async (t) => {
  const { serviceA } = await makePair(t);
  const lines = serviceA.statusLines().join('\n');

  assert.match(lines, /session-a/);
  assert.match(lines, /\.sock/);
  assert.match(lines, /peers\s+1 other session/);
});

test('presence is published so the other session sees busy and idle', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  const stateOf = (id) => serviceA.peers().find((peer) => peer.record.id === id)?.record.busy;

  assert.equal(stateOf('session-b'), false);

  serviceB.setBusy(true);
  assert.equal(stateOf('session-b'), true);

  serviceB.setBusy(false);
  assert.equal(stateOf('session-b'), false);
});

test('a model change is republished in the registry', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  serviceB.refreshModel('model-c');

  assert.equal(serviceA.peers().find((peer) => peer.record.id === 'session-b')?.record.model, 'model-c');
});

test('the inbox reports pending questions and held commands', async (t) => {
  const { serviceA, serviceB } = await makePair(t);

  serviceB.setBusy(true);
  await serviceA.send({ to: 'project-b:sess', text: 'answer me', replyRequested: true });
  await serviceA.send({ to: 'project-b:sess', text: '/review', kind: 'command' });

  const inbox = serviceB.inbox();

  assert.equal(inbox.pending.length, 1);
  assert.equal(inbox.pending[0].from.name, 'project-a:sess');
  assert.equal(inbox.pending[0].kind, 'message');
  assert.equal(inbox.pending[0].text, 'answer me');
  assert.equal(inbox.queued.length, 1);
  assert.equal(inbox.queued[0].kind, 'command');
});

test('an automatic answer leaves a card in the answering transcript', async (t) => {
  const { serviceA, serviceB, b } = await makePair(t);

  await serviceA.send({ to: 'project-b:sess', text: 'question', replyRequested: true });
  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('answer')] }),
    false
  );

  const card = b.calls.appendEntry.find(([type]) => type === 'intercom-sent');

  assert.ok(card, 'the answer must leave a sent card');
  assert.equal(card[1].kind, 'reply');
  assert.equal(card[1].to.name, 'project-a:sess');
  assert.equal(card[1].text, 'answer');
});

test('statusLines reports the presence of the session', async (t) => {
  const { serviceA } = await makePair(t);

  assert.match(serviceA.statusLines().join('\n'), /state\s+idle/);

  serviceA.setBusy(true);
  assert.match(serviceA.statusLines().join('\n'), /state\s+busy/);
});

test('a probe answers with the peer state and a latency, without delivering anything', async (t) => {
  // Every clock read advances by one millisecond, so the two reads a probe
  // makes (before and after the round trip) differ by the work in between.
  let clock = 1000;
  const tick = () => (clock += 1);
  const { env } = tempEnv(t);
  const a = createMockPi();
  const b = createMockPi();
  const serviceA = new IntercomService({ pi: a.pi, env, now: tick });
  const serviceB = new IntercomService({ pi: b.pi, env, now: tick });

  await serviceA.start(makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' }));
  await serviceB.start(makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b' }));

  t.after(async () => {
    await serviceA.stop();
    await serviceB.stop();
  });

  serviceB.setBusy(true);

  const result = await serviceA.probe('project-b:sess');

  assert.equal(result.ok, true);
  assert.ok(result.latencyMs >= 1, `expected a measured latency, got ${result.latencyMs}`);
  assert.equal(result.peer.id, 'session-b');
  assert.equal(result.peerName, 'project-b:sess');
  assert.equal(result.busy, true);
  assert.equal(result.model, 'model-a');

  assert.equal(b.calls.sendMessage.length, 0);
  assert.equal(b.calls.sendUserMessage.length, 0);
  assert.equal(a.calls.appendEntry.length, 0);
});

test('a probe to an unknown peer fails like a send', async (t) => {
  const { serviceA } = await makePair(t);

  const result = await serviceA.probe('nobody');

  assert.equal(result.ok, false);
  assert.match(result.error, /no session matches/);
});

const senderIdentity = { id: 'session-sender', name: 'peer', cwd: '/tmp/peer', pid: process.pid };

function commandEnvelope(text, overrides = {}) {
  return createEnvelope({ from: senderIdentity, text, kind: 'command', ...overrides });
}

test('safe mode refuses a session-control command from a peer', async (t) => {
  const { serviceB, b, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR);

  const ack = await serviceB.handleInbound(commandEnvelope('/intercom accept off'));

  assert.equal(ack.ok, false);
  assert.equal(ack.refused, true);
  assert.match(ack.error, /session-control/);
  assert.equal(b.calls.sendUserMessage.length, 0);

  const audit = b.calls.appendEntry.find(([type]) => type === 'intercom-command');

  assert.ok(audit);
  assert.equal(audit[1].outcome, 'refused');
  assert.equal(audit[1].command, '/intercom accept off');
});

test('safe mode still runs an ordinary command and audits it', async (t) => {
  const { serviceB, b, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR);

  const ack = await serviceB.handleInbound(commandEnvelope('/review src'));

  assert.equal(ack.ok, true);
  assert.deepEqual(
    b.calls.sendUserMessage.map(([content]) => content),
    ['/review src']
  );

  const audit = b.calls.appendEntry.find(([type]) => type === 'intercom-command');

  assert.equal(audit[1].outcome, 'ran');
});

test('the policy can be widened, tightened and pinned', async (t) => {
  const { serviceB, b, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR);

  assert.equal(serviceB.setCommandPolicy('all').ok, true);
  assert.equal((await serviceB.handleInbound(commandEnvelope('/intercom name hijacked'))).ok, true);

  assert.equal(serviceB.setCommandPolicy('off').ok, true);
  assert.equal((await serviceB.handleInbound(commandEnvelope('/review src'))).ok, false);

  // The widened command was dispatched; the tightened one never reached pi.
  assert.deepEqual(
    b.calls.sendUserMessage.map(([content]) => content),
    ['/intercom name hijacked']
  );
});

test('PI_INTERCOM_COMMANDS pins the policy', async (t) => {
  const { env } = tempEnv(t);
  const service = new IntercomService({ pi: createMockPi().pi, env: { ...env, PI_INTERCOM_COMMANDS: 'off' } });

  await service.start(makeCtx({ sessionId: 'session-pinned', cwd: '/tmp/pinned' }));

  t.after(async () => {
    await service.stop();
  });

  assert.equal(service.commandPolicy, 'off');
  assert.deepEqual(service.setCommandPolicy('all'), {
    ok: false,
    reason: 'PI_INTERCOM_COMMANDS pins remote commands to "off" for this session',
  });
});

test('a held command is re-checked when it is finally dispatched', async (t) => {
  const { serviceB, b, ctxB, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR);
  serviceB.setBusy(true);
  assert.equal((await serviceB.handleInbound(commandEnvelope('/review src'))).queued, true);

  serviceB.setCommandPolicy('off');
  await serviceB.onSettled(ctxB, false);

  assert.equal(b.calls.sendUserMessage.length, 0);
  assert.equal(serviceB.queuedCommands, 0);

  const audits = b.calls.appendEntry.filter(([type]) => type === 'intercom-command');

  assert.deepEqual(
    audits.map(([, details]) => details.outcome),
    ['queued', 'refused']
  );
});

test('a request this session sent is tracked until the answer arrives', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  const result = await serviceA.send({ to: 'project-b:sess', text: 'status?', replyRequested: true });

  assert.equal(serviceA.outgoingRequests().length, 1);
  assert.equal(serviceA.outgoingRequests()[0].id, result.envelopeId);
  assert.equal(serviceA.outgoingRequests()[0].to.name, 'project-b:sess');

  await serviceB.onSettled(
    makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('fine')] }),
    false
  );

  assert.equal(serviceA.outgoingRequests().length, 0);
  assert.equal(a.calls.sendMessage.length, 1);
});

test('an unanswered request expires with a warning instead of staying silent', async (t) => {
  let clock = 1_000;
  const { env } = tempEnv(t);
  const a = createMockPi();
  const b = createMockPi();
  const serviceA = new IntercomService({ pi: a.pi, env, now: () => clock });
  const serviceB = new IntercomService({ pi: b.pi, env, now: () => clock });

  await serviceA.start(makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' }));
  await serviceB.start(makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b' }));

  t.after(async () => {
    await serviceA.stop();
    await serviceB.stop();
  });

  await serviceA.send({ to: 'project-b:sess', text: 'never answered', replyRequested: true });
  assert.equal(serviceA.outgoingRequests().length, 1);

  clock += 16 * 60 * 1000;
  const ctx = makeCtx({ sessionId: 'session-a', cwd: '/tmp/project-a' });

  await serviceA.onSettled(ctx, false);

  assert.equal(serviceA.outgoingRequests().length, 0);
  assert.match(ctx.ui.notifications.at(-1)[0], /no answer from "project-b:sess" after 16m/);
});

test('broadcast reaches every other session and reports each outcome', async (t) => {
  const { serviceA, serviceB, b, env } = await makePair(t);
  const third = new IntercomService({ pi: createMockPi().pi, env });

  await third.start(makeCtx({ sessionId: 'session-c', cwd: '/tmp/project-c' }));
  t.after(async () => {
    await third.stop();
  });

  serviceB.setAccept(false);

  const outcomes = await serviceA.broadcast('all hands');

  assert.equal(outcomes.length, 2);

  const byName = new Map(outcomes.map((outcome) => [outcome.peer.name, outcome.result]));

  assert.equal(byName.get('project-b:sess').ok, false);
  assert.match(byName.get('project-b:sess').error, /does not accept/);
  assert.equal(byName.get('project-c:sess').ok, true);
  assert.equal(b.calls.sendMessage.length, 0);
});

test('status reports the command policy and the unanswered requests', async (t) => {
  const { serviceA } = await makePair(t);

  await serviceA.send({ to: 'project-b:sess', text: 'status?', replyRequested: true });

  const lines = serviceA.statusLines().join('\n');

  assert.match(lines, /commands\s+safe/);
  assert.match(lines, /requests\s+1 awaiting/);
});

test('an envelope from an unknown sender is refused, and accepted once it is registered', async (t) => {
  const { serviceB, env } = await makePair(t);
  const ghost = { id: 'session-ghost', name: 'ghost', cwd: '/tmp/ghost', pid: process.pid };

  const refused = await serviceB.handleInbound(createEnvelope({ from: ghost, text: 'hello' }));

  assert.equal(refused.ok, false);
  assert.match(refused.error, /unknown sender/);

  registerFakePeer(env.PI_INTERCOM_DIR, { id: 'session-ghost', name: 'ghost' });

  const accepted = await serviceB.handleInbound(createEnvelope({ from: ghost, text: 'hello' }));

  assert.equal(accepted.ok, true);
});

test('an envelope whose pid does not match its record is refused', async (t) => {
  const { serviceB, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR, { id: 'session-ghost', pid: process.pid + 1 });

  const refused = await serviceB.handleInbound(
    createEnvelope({
      from: { id: 'session-ghost', name: 'ghost', cwd: '/tmp/ghost', pid: process.pid },
      text: 'impersonation',
    })
  );

  assert.equal(refused.ok, false);
  assert.match(refused.error, /unknown sender/);
});

test('with automatic answers off, a question is withheld and stays owed', async (t) => {
  const { serviceA, serviceB, a } = await makePair(t);

  serviceB.setAutoreply(false);
  await serviceA.send({ to: 'project-b:sess', text: 'question', replyRequested: true });

  const settled = makeCtx({ sessionId: 'session-b', cwd: '/tmp/project-b', branch: [assistantEntry('secret')] });

  await serviceB.onSettled(settled, false);

  assert.equal(a.calls.sendMessage.length, 0);
  assert.equal(serviceA.outgoingRequests().length, 1);
  assert.match(settled.ui.notifications.at(-1)[0], /withheld because automatic answers are off/);
});

test('the environment can pin automatic answers off', async (t) => {
  const { env } = tempEnv(t);
  const service = new IntercomService({ pi: createMockPi().pi, env: { ...env, PI_INTERCOM_AUTOREPLY: 'off' } });

  await service.start(makeCtx({ sessionId: 'session-quiet', cwd: '/tmp/quiet' }));

  t.after(async () => {
    await service.stop();
  });

  assert.equal(service.autoreply, false);
  assert.deepEqual(service.setAutoreply(true), {
    ok: false,
    reason: 'PI_INTERCOM_AUTOREPLY pins automatic answers to off for this session',
  });
});

test('this session is never reported stale', async (t) => {
  const { serviceA, env } = await makePair(t);

  writeFileSync(
    peerFile(env.PI_INTERCOM_DIR, 'session-a'),
    JSON.stringify({
      protocol: 1,
      id: 'session-a',
      sessionId: 'session-a',
      name: 'a',
      cwd: '/tmp/project-a',
      pid: process.pid,
      socketPath: '/tmp/a.sock',
      startedAt: 1,
      updatedAt: 1,
    })
  );

  const self = serviceA.peers().find((peer) => peer.self);

  assert.equal(self.record.stale, false);
});

test('broadcast skips a stale peer instead of waiting for its timeout', async (t) => {
  const { serviceA, serviceB, env } = await makePair(t);

  registerFakePeer(env.PI_INTERCOM_DIR, { id: 'session-hung', name: 'hung', updatedAt: 1 });

  const outcomes = await serviceA.broadcast('hello');
  const byName = new Map(outcomes.map((outcome) => [outcome.peer.name, outcome.result]));

  assert.equal(byName.get('hung').ok, false);
  assert.match(byName.get('hung').error, /stale/);
  assert.equal(byName.get('project-b:sess').ok, true);
  assert.equal(serviceB.peers().length, 3);
});

test('status reports the automatic answer preference', async (t) => {
  const { serviceA } = await makePair(t);

  assert.match(serviceA.statusLines().join('\n'), /autoreply yes/);

  serviceA.setAutoreply(false);
  assert.match(serviceA.statusLines().join('\n'), /autoreply no/);
});
