/**
 * pi-intercom - reply tests
 *
 * The answer is only as good as the text it lifts out of the branch, and only
 * as safe as its bounds: a session must not accumulate an unbounded debt.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createEnvelope } from '../lib/_protocol.ts';
import { lastAssistantText, PendingReplyTracker } from '../lib/_replies.ts';

const identity = { id: 'sender', name: 'sender', cwd: '/tmp/sender', pid: 1 };

function request(id = 'req-1') {
  return createEnvelope({ from: identity, text: 'question', replyRequested: true, id });
}

test('lastAssistantText reads the last assistant text block', () => {
  const entries = [
    { type: 'message', message: { role: 'user', content: 'hi' } },
    { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'first' }] } },
    { type: 'message', message: { role: 'toolResult', content: [{ type: 'text', text: 'tool' }] } },
    { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'second' }] } },
  ];

  assert.equal(lastAssistantText(entries), 'second');
});

test('lastAssistantText accepts a string content and joins text blocks', () => {
  assert.equal(lastAssistantText([{ type: 'message', message: { role: 'assistant', content: 'plain' } }]), 'plain');
  assert.equal(
    lastAssistantText([
      {
        type: 'message',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'hmm' },
            { type: 'text', text: 'one' },
            { type: 'text', text: 'two' },
          ],
        },
      },
    ]),
    'one\ntwo'
  );
});

test('lastAssistantText skips empty and malformed entries', () => {
  assert.equal(lastAssistantText([]), undefined);
  assert.equal(lastAssistantText([null, 42, { type: 'custom' }]), undefined);
  assert.equal(lastAssistantText([{ type: 'message', message: { role: 'assistant', content: [] } }]), undefined);
  assert.equal(
    lastAssistantText([{ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: '  ' }] } }]),
    undefined
  );
});

test('lastAssistantText truncates a huge answer', () => {
  const text = lastAssistantText(
    [{ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(200) }] } }],
    50
  );

  assert.ok(text.length <= 90);
  assert.match(text, /reply truncated/);
});

test('the tracker ignores a plain message and a reply', () => {
  const tracker = new PendingReplyTracker();

  assert.equal(tracker.add(createEnvelope({ from: identity, text: 'fyi' })), false);
  assert.equal(tracker.add(createEnvelope({ from: identity, text: 'answer', kind: 'reply' })), false);
  assert.equal(tracker.size, 0);
});

test('the tracker stores a request once', () => {
  const tracker = new PendingReplyTracker();

  assert.equal(tracker.add(request('req-1')), true);
  assert.equal(tracker.add(request('req-1')), false);
  assert.equal(tracker.size, 1);
});

test('the tracker evicts the oldest request at capacity', () => {
  const tracker = new PendingReplyTracker({ capacity: 2 });

  tracker.add(request('req-1'));
  tracker.add(request('req-2'));
  tracker.add(request('req-3'));

  assert.deepEqual(
    tracker.drain().map((pending) => pending.envelope.id),
    ['req-2', 'req-3']
  );
  assert.equal(tracker.size, 0);
});

test('the tracker drops a request older than its ttl', () => {
  const tracker = new PendingReplyTracker({ ttlMs: 1000 });

  tracker.add(request('old'), 0);
  tracker.add(request('fresh'), 5000);

  assert.deepEqual(
    tracker.drain(5500).map((pending) => pending.envelope.id),
    ['fresh']
  );
});

test('clear forgets every request without answering it', () => {
  const tracker = new PendingReplyTracker();

  tracker.add(request('req-1'));
  tracker.clear();

  assert.equal(tracker.size, 0);
  assert.deepEqual(tracker.drain(), []);
});
