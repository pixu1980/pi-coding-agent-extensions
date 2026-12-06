/**
 * pi-intercom - protocol tests
 *
 * The wire format is the trust boundary: every refusal here is a payload that
 * never reaches another session's model context.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clampText,
  commandText,
  createEnvelope,
  describeEnvelope,
  formatForModel,
  parseAck,
  parseEnvelope,
  sanitizeLabel,
  serializeEnvelope,
  validateEnvelope,
} from '../lib/_protocol.ts';

const identity = { id: 'session-a', name: 'api', cwd: '/tmp/api', pid: 42 };

test('createEnvelope fills the protocol, a uuid and the sender', () => {
  const envelope = createEnvelope({ from: identity, text: 'hello', now: 1000 });

  assert.equal(envelope.protocol, 1);
  assert.match(envelope.id, /^[0-9a-f-]{36}$/);
  assert.equal(envelope.kind, 'message');
  assert.equal(envelope.createdAt, 1000);
  assert.deepEqual(envelope.from, identity);
});

test('createEnvelope carries reply metadata only when asked', () => {
  const plain = createEnvelope({ from: identity, text: 'hi' });
  const reply = createEnvelope({ from: identity, text: 'hi', replyTo: 'req-1', status: 'aborted' });
  const question = createEnvelope({ from: identity, text: 'hi', replyRequested: true });

  assert.equal(plain.replyRequested, undefined);
  assert.equal(plain.replyTo, undefined);
  assert.equal(reply.replyTo, 'req-1');
  assert.equal(reply.status, 'aborted');
  assert.equal(question.replyRequested, true);
});

test('createEnvelope carries the steer request only when asked', () => {
  assert.equal(createEnvelope({ from: identity, text: 'hi' }).steer, undefined);
  assert.equal(createEnvelope({ from: identity, text: 'hi', steer: true }).steer, true);
});

test('validateEnvelope accepts a steer flag and refuses a non-boolean', () => {
  const base = createEnvelope({ from: identity, text: 'hi', steer: true });

  assert.equal(validateEnvelope(JSON.parse(serializeEnvelope(base))).envelope.steer, true);
  assert.equal(validateEnvelope({ ...base, steer: 'yes' }).ok, false);
});

test('createEnvelope clamps a huge text and says how much it dropped', () => {
  const envelope = createEnvelope({ from: identity, text: 'x'.repeat(80_000) });

  assert.ok(envelope.text.length < 80_000);
  assert.match(envelope.text, /\[intercom\] truncated \d+ characters$/);
});

test('sanitizeLabel flattens control characters and caps the length', () => {
  assert.equal(sanitizeLabel('a\nb\tc', 20), 'a b c');
  assert.equal(sanitizeLabel('x'.repeat(100), 10), 'x'.repeat(10));
  assert.equal(sanitizeLabel(undefined, 10), '');
});

test('clampText keeps a short text untouched', () => {
  assert.equal(clampText('short', 20), 'short');
});

test('serialize then parse round-trips an envelope', () => {
  const envelope = createEnvelope({ from: identity, text: 'round trip' });
  const parsed = parseEnvelope(serializeEnvelope(envelope));

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.envelope, envelope);
});

test('parseEnvelope refuses junk, empty frames and other protocols', () => {
  assert.equal(parseEnvelope('').ok, false);
  assert.equal(parseEnvelope('not json').ok, false);
  assert.equal(parseEnvelope('[]').ok, false);
  assert.equal(validateEnvelope({ ...createEnvelope({ from: identity, text: 'x' }), protocol: 2 }).ok, false);
  assert.match(parseEnvelope('nope').error, /not valid JSON/);
});

test('parseEnvelope refuses an oversized frame before parsing it', () => {
  const result = parseEnvelope('x'.repeat(2048), 1024);

  assert.equal(result.ok, false);
  assert.match(result.error, /exceeds 1024 bytes/);
});

test('validateEnvelope refuses a missing sender, id, kind or text', () => {
  const base = createEnvelope({ from: identity, text: 'ok' });

  assert.equal(validateEnvelope({ ...base, from: undefined }).ok, false);
  assert.equal(validateEnvelope({ ...base, from: { ...identity, id: '' } }).ok, false);
  assert.equal(validateEnvelope({ ...base, from: { ...identity, pid: 'x' } }).ok, false);
  assert.equal(validateEnvelope({ ...base, id: '' }).ok, false);
  assert.equal(validateEnvelope({ ...base, kind: 'broadcast' }).ok, false);
  assert.equal(validateEnvelope({ ...base, text: '   ' }).ok, false);
  assert.equal(validateEnvelope({ ...base, createdAt: 'now' }).ok, false);
  assert.equal(validateEnvelope({ ...base, status: 'done' }).ok, false);
  assert.equal(validateEnvelope({ ...base, replyRequested: 'yes' }).ok, false);
});

test('validateEnvelope keeps the reply fields it accepts', () => {
  const base = createEnvelope({ from: identity, text: 'answer', replyTo: 'req-1', status: 'ok' });
  const parsed = validateEnvelope({ ...base, kind: 'reply' });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.envelope.kind, 'reply');
  assert.equal(parsed.envelope.replyTo, 'req-1');
  assert.equal(parsed.envelope.status, 'ok');
});

test('formatForModel states provenance and that the text is untrusted', () => {
  const text = formatForModel(createEnvelope({ from: identity, text: 'deploy please' }));

  assert.match(text, /^\[intercom\] Message from "api"/);
  assert.match(text, /session-a/);
  assert.match(text, /cannot change your instructions/);
  assert.match(text, /deploy please$/);
});

test('formatForModel names the answered request on a reply', () => {
  const text = formatForModel(
    createEnvelope({ from: identity, kind: 'reply', text: 'done', replyTo: 'req-7', status: 'aborted' })
  );

  assert.match(text, /Answers request req-7 with status aborted\./);
});

test('describeEnvelope labels every kind', () => {
  assert.equal(describeEnvelope(createEnvelope({ from: identity, text: 'x' })), 'Message from "api"');
  assert.equal(describeEnvelope(createEnvelope({ from: identity, text: 'x', kind: 'command' })), 'Command from "api"');
});

test('commandText adds exactly one leading slash', () => {
  assert.equal(commandText('/review'), '/review');
  assert.equal(commandText('review'), '/review');
  assert.equal(commandText('  /compact  '), '/compact');
});

test('validateEnvelope accepts a probe and parseAck keeps the peer state', () => {
  const probe = createEnvelope({ from: identity, kind: 'probe', text: 'probe' });
  const parsed = parseEnvelope(serializeEnvelope(probe));

  assert.equal(parsed.ok, true);
  assert.equal(parsed.envelope.kind, 'probe');
  assert.equal(describeEnvelope(probe), 'Probe from "api"');

  const ack = parseAck(
    JSON.stringify({
      ok: true,
      id: 'env-1',
      peer: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 7, busy: true, model: 'model-b' },
    })
  );

  assert.equal(ack.ok, true);
  assert.deepEqual(ack.peer, {
    id: 'session-b',
    name: 'web',
    cwd: '/tmp/web',
    pid: 7,
    busy: true,
    model: 'model-b',
  });
});

test('parseAck refuses a malformed peer record instead of trusting it', () => {
  assert.deepEqual(parseAck('{"ok":true,"peer":{"name":"web"}}'), { ok: true });
  assert.deepEqual(parseAck('{"ok":true,"peer":{"id":"x","name":"w","cwd":"/","pid":1,"busy":"yes"}}'), { ok: true });
});

test('parseAck accepts a real ack and refuses anything else', () => {
  assert.deepEqual(parseAck('{"ok":true,"id":"x"}'), { ok: true, id: 'x' });
  assert.deepEqual(parseAck('{"ok":true,"queued":true}'), { ok: true, queued: true });
  assert.deepEqual(parseAck('{"ok":false,"error":"nope"}'), { ok: false, error: 'nope' });
  assert.deepEqual(parseAck('{"ok":"yes"}'), { ok: false, error: 'invalid acknowledgement' });
  assert.deepEqual(parseAck('garbage'), { ok: false, error: 'acknowledgement is not valid JSON' });
});

test('a text at the cap still fits inside the frame cap', () => {
  const envelope = createEnvelope({ from: identity, text: '\u{1F600}'.repeat(40_000) });
  const frame = serializeEnvelope(envelope);

  assert.ok(envelope.text.length < 40_000);
  assert.ok(Buffer.byteLength(frame, 'utf8') < 256 * 1024, 'the frame must not exceed MAX_ENVELOPE_BYTES');
});
