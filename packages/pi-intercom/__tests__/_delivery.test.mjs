/**
 * pi-intercom - delivery tests
 *
 * The matrix decides whether a peer interrupts a turn, waits for one, or is
 * refused. It is pure, so every combination is cheap to pin.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { executeDelivery, messageDetails, planDelivery } from '../lib/_delivery.ts';
import { createEnvelope } from '../lib/_protocol.ts';

const identity = { id: 'sender', name: 'sender', cwd: '/tmp/sender', pid: 42 };

function envelope(overrides = {}) {
  return createEnvelope({ from: identity, text: 'hello', ...overrides });
}

function plan(kind, { idle = true, accept = true, selfId = 'self', replyRequested = false, steer = false } = {}) {
  return planDelivery({
    envelope: envelope({
      kind,
      ...(replyRequested ? { replyRequested: true, replyTo: 'r' } : {}),
      ...(steer ? { steer: true } : {}),
    }),
    idle,
    accept,
    selfId,
  });
}

test('a message from the same session is ignored', () => {
  const decision = planDelivery({ envelope: envelope(), idle: true, accept: true, selfId: 'sender' });

  assert.deepEqual(decision, { action: 'ignore', reason: 'a session cannot message itself' });
});

test('a session that refuses messages ignores every kind', () => {
  for (const kind of ['message', 'prompt', 'command', 'reply']) {
    assert.equal(plan(kind, { accept: false }).action, 'ignore');
  }
});

test('an idle session receives a message immediately and starts a turn', () => {
  const decision = plan('message');

  assert.equal(decision.action, 'deliver');
  assert.equal(decision.plan.channel, 'message');
  assert.equal(decision.plan.triggerTurn, true);
  assert.equal(decision.plan.deliverAs, undefined);
});

test('a streaming session receives a message as a follow-up', () => {
  const decision = plan('message', { idle: false });

  assert.equal(decision.action, 'deliver');
  assert.equal(decision.plan.deliverAs, 'followUp');
});

test('a peer that asked to interrupt steers the streaming turn instead', () => {
  assert.equal(plan('message', { idle: false, steer: true }).plan.deliverAs, 'steer');
  assert.equal(plan('prompt', { idle: false, steer: true }).plan.deliverAs, 'steer');
  assert.equal(plan('message', { idle: true, steer: true }).plan.deliverAs, undefined);
});

test('a prompt becomes a user message with the same queueing rule', () => {
  assert.equal(plan('prompt').plan.channel, 'prompt');
  assert.equal(plan('prompt').plan.deliverAs, undefined);
  assert.equal(plan('prompt', { idle: false }).plan.deliverAs, 'followUp');
});

test('a command is dispatched only on an idle session', () => {
  const idle = plan('command');

  assert.equal(idle.action, 'deliver');
  assert.equal(idle.plan.expandPromptTemplates, true);
  assert.equal(idle.plan.deliverAs, undefined);

  const busy = plan('command', { idle: false });

  assert.equal(busy.action, 'queue');
  assert.match(busy.reason, /idle/);
});

test('a reply is a message that never asks for another reply', () => {
  const decision = plan('reply', { idle: false });

  assert.equal(decision.action, 'deliver');
  assert.equal(decision.plan.channel, 'message');
  assert.equal(decision.trackReply, false);
});

test('only a request that asks for an answer is tracked', () => {
  assert.equal(plan('message').trackReply, false);
  assert.equal(plan('message', { replyRequested: true }).trackReply, true);
  assert.equal(plan('prompt', { replyRequested: true }).trackReply, true);
  assert.equal(plan('command', { replyRequested: true }).trackReply, true);
});

test('executeDelivery sends a custom message for a peer message', () => {
  const calls = [];

  executeDelivery(
    {
      sendMessage: (message, options) => calls.push(['sendMessage', message, options]),
      sendUserMessage: (content, options) => calls.push(['sendUserMessage', content, options]),
    },
    envelope({ kind: 'reply', replyTo: 'req-1', status: 'ok' }),
    { channel: 'message', triggerTurn: true, deliverAs: 'followUp' }
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'sendMessage');
  assert.equal(calls[0][1].customType, 'intercom-message');
  assert.equal(calls[0][1].display, true);
  assert.match(calls[0][1].content, /^\[intercom\] Reply from "sender"/);
  assert.deepEqual(calls[0][2], { triggerTurn: true, deliverAs: 'followUp' });
});

test('executeDelivery sends a user message for a prompt', () => {
  const calls = [];

  executeDelivery(
    {
      sendMessage: () => assert.fail('a prompt must not become a custom message'),
      sendUserMessage: (content, options) => calls.push([content, options]),
    },
    envelope({ kind: 'prompt', text: 'summarise the diff' }),
    { channel: 'prompt', deliverAs: 'followUp' }
  );

  assert.deepEqual(calls, [['summarise the diff', { deliverAs: 'followUp' }]]);
});

test('executeDelivery dispatches a command with one leading slash', () => {
  const calls = [];

  executeDelivery(
    {
      sendMessage: () => assert.fail('a command must not become a custom message'),
      sendUserMessage: (content, options) => calls.push([content, options]),
    },
    envelope({ kind: 'command', text: 'review src' }),
    { channel: 'command', expandPromptTemplates: true }
  );

  assert.deepEqual(calls, [['/review src', { expandPromptTemplates: true }]]);
});

test('messageDetails keeps the provenance and drops the body', () => {
  const details = messageDetails(envelope({ replyRequested: true, replyTo: 'req-9' }));

  assert.deepEqual(details, {
    id: details.id,
    kind: 'message',
    from: identity,
    createdAt: details.createdAt,
    replyTo: 'req-9',
  });
  assert.equal('text' in details, false);
});
