/**
 * pi-intercom - renderer tests
 *
 * Rendering is where a peer-supplied name could break the transcript, so these
 * tests check the header, the collapse and the escaping of control characters.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  contentText,
  createIntercomMessageRenderer,
  createCommandEntryRenderer,
  createInboxEntryRenderer,
  createPeersEntryRenderer,
  createSentEntryRenderer,
  envelopeHeader,
} from '../lib/_render.ts';
import { makeTheme } from '../../../test/harness.mjs';

const theme = makeTheme();

function message(overrides = {}) {
  return {
    role: 'custom',
    customType: 'intercom-message',
    content: 'hello from the other side',
    display: true,
    timestamp: Date.now(),
    details: {
      id: 'env-1',
      kind: 'message',
      from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
      createdAt: Date.UTC(2026, 0, 1, 9, 5),
    },
    ...overrides,
  };
}

test('contentText keeps text blocks and names images', () => {
  assert.equal(contentText('  plain  '), 'plain');
  assert.equal(
    contentText([
      { type: 'text', text: 'before' },
      { type: 'image', data: 'xx', mimeType: 'image/png' },
    ]),
    'before\n[image image/png]'
  );
});

test('the header names the kind, the sender and the session', () => {
  const header = envelopeHeader(message().details, theme);

  assert.match(header, /Message from "web"/);
  assert.match(header, /session-b|session/);
  assert.match(header, /09:05/);
});

test('a name with control characters is flattened in the header', () => {
  const header = envelopeHeader(
    { ...message().details, from: { ...message().details.from, name: 'evil\nname' } },
    theme
  );

  assert.equal(header.includes('\nname'), false);
});

test('a reply header says Reply', () => {
  const header = envelopeHeader({ ...message().details, kind: 'reply', status: 'ok', replyTo: 'req-1' }, theme);

  assert.match(header, /Reply from "web"/);
});

test('a collapsed message hides the tail and says how much is hidden', () => {
  const renderer = createIntercomMessageRenderer();
  const lines = Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n');
  const component = renderer(message({ content: lines }), { expanded: false, outputPad: 0 }, theme);
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /line 0/);
  assert.match(rendered, /line 5/);
  assert.doesNotMatch(rendered, /line 6/);
  assert.match(rendered, /4 more line/);
});

test('an expanded message shows every line', () => {
  const renderer = createIntercomMessageRenderer();
  const lines = Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n');
  const component = renderer(message({ content: lines }), { expanded: true, outputPad: 0 }, theme);
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /line 9/);
  assert.doesNotMatch(rendered, /more line/);
});

test('an empty body still renders the header', () => {
  const renderer = createIntercomMessageRenderer();
  const component = renderer(message({ content: '   ' }), { expanded: false, outputPad: 0 }, theme);

  assert.match(component.render(80).join('\n'), /Message from "web"/);
});

test('a missing details object still renders a usable header', () => {
  const renderer = createIntercomMessageRenderer();
  const component = renderer(message({ details: undefined }), { expanded: false, outputPad: 0 }, theme);

  assert.match(component.render(80).join('\n'), /Message from "peer"/);
});

test('the peer card lists every session and marks the local one', () => {
  const renderer = createPeersEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-1',
      customType: 'intercom-peers',
      timestamp: Date.now(),
      data: {
        at: Date.now(),
        peers: [
          {
            self: true,
            record: {
              protocol: 1,
              id: 'session-a',
              sessionId: 'session-a',
              name: 'api',
              cwd: '/tmp/api',
              pid: 1,
              socketPath: '/tmp/a.sock',
              startedAt: 1,
              updatedAt: 2,
            },
          },
          {
            self: false,
            record: {
              protocol: 1,
              id: 'session-b',
              sessionId: 'session-b',
              name: 'web',
              cwd: '/tmp/web',
              pid: 2,
              socketPath: '/tmp/b.sock',
              model: 'model-b',
              busy: true,
              stale: false,
              startedAt: 1,
              updatedAt: 2,
            },
          },
        ],
      },
    },
    { expanded: false },
    theme
  );
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /intercom peers/);
  assert.match(rendered, /1 other session/);
  assert.match(rendered, /api/);
  assert.match(rendered, /\(this session\)/);
  assert.match(rendered, /web/);
  assert.match(rendered, /model-b/);
  assert.match(rendered, /busy/);
});

test('an empty peer card says so', () => {
  const renderer = createPeersEntryRenderer();
  const component = renderer(
    { type: 'custom', id: 'entry-2', customType: 'intercom-peers', timestamp: Date.now(), data: { at: 1, peers: [] } },
    { expanded: false },
    theme
  );

  assert.match(component.render(80).join('\n'), /No live pi session registered/);
});

test('the outbound card names the recipient, the kind and the text', () => {
  const renderer = createSentEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-3',
      customType: 'intercom-sent',
      timestamp: Date.now(),
      data: {
        at: Date.UTC(2026, 0, 1, 9, 12),
        to: { id: 'session-b', name: 'web', cwd: '/tmp/web' },
        kind: 'command',
        text: '/review src',
        envelopeId: 'env-3',
        queued: true,
      },
    },
    { expanded: false },
    theme
  );
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /Command sent to "web"/);
  assert.match(rendered, /09:12/);
  assert.match(rendered, /queued/);
  assert.match(rendered, /\/review src/);
});

test('a long outbound text collapses like an inbound one', () => {
  const renderer = createSentEntryRenderer();
  const lines = Array.from({ length: 9 }, (_, index) => `line ${index}`).join('\n');
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-4',
      customType: 'intercom-sent',
      timestamp: Date.now(),
      data: {
        at: Date.now(),
        to: { id: 'session-b', name: 'web', cwd: '/tmp/web' },
        kind: 'prompt',
        text: lines,
        envelopeId: 'env-4',
        queued: false,
      },
    },
    { expanded: false },
    theme
  );
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /line 5/);
  assert.doesNotMatch(rendered, /line 6/);
  assert.match(rendered, /3 more line/);
});

test('the inbox card lists questions and held commands', () => {
  const renderer = createInboxEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-5',
      customType: 'intercom-inbox',
      timestamp: Date.now(),
      data: {
        at: Date.now(),
        pending: [
          {
            id: 'env-5',
            from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
            kind: 'message',
            text: 'what changed?',
            receivedAt: Date.now() - 120_000,
          },
        ],
        queued: [
          {
            id: 'env-6',
            from: { id: 'session-c', name: 'docs', cwd: '/tmp/docs', pid: 3 },
            kind: 'command',
            text: '/review src',
          },
        ],
      },
    },
    { expanded: false },
    theme
  );
  const rendered = component.render(120).join('\n');

  assert.match(rendered, /intercom inbox/);
  assert.match(rendered, /1 question/);
  assert.match(rendered, /web/);
  assert.match(rendered, /what changed\?/);
  assert.match(rendered, /\/review src/);
});

test('an empty inbox says there is nothing to answer', () => {
  const renderer = createInboxEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-6',
      customType: 'intercom-inbox',
      timestamp: Date.now(),
      data: { at: 1, pending: [], queued: [] },
    },
    { expanded: false },
    theme
  );

  assert.match(component.render(80).join('\n'), /Nothing owed/);
});

test('a stale peer is marked in the card', () => {
  const renderer = createPeersEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-7',
      customType: 'intercom-peers',
      timestamp: Date.now(),
      data: {
        at: Date.now(),
        peers: [
          {
            self: false,
            record: {
              protocol: 1,
              id: 'session-b',
              sessionId: 'session-b',
              name: 'web',
              cwd: '/tmp/web',
              pid: 2,
              socketPath: '/tmp/b.sock',
              stale: true,
              startedAt: 1,
              updatedAt: 2,
            },
          },
        ],
      },
    },
    { expanded: false },
    theme
  );

  assert.match(component.render(120).join('\n'), /stale/);
});

test('the command audit card names the outcome, the sender and the command', () => {
  const renderer = createCommandEntryRenderer();
  const details = {
    at: Date.UTC(2026, 0, 1, 9, 30),
    from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
    command: '/intercom accept off',
    outcome: 'refused',
    reason: '"intercom" is a session-control command and is refused in safe mode',
  };
  const refused = renderer(
    { type: 'custom', id: 'entry-8', customType: 'intercom-command', timestamp: Date.now(), data: details },
    { expanded: false },
    theme
  )
    .render(160)
    .join('\n');

  assert.match(refused, /Command refused from "web"/);
  assert.match(refused, /09:30/);
  assert.match(refused, /session-control/);
  assert.match(refused, /\/intercom accept off/);

  const ran = renderer(
    {
      type: 'custom',
      id: 'entry-9',
      customType: 'intercom-command',
      timestamp: Date.now(),
      data: { ...details, outcome: 'ran', reason: undefined },
    },
    { expanded: false },
    theme
  )
    .render(120)
    .join('\n');

  assert.match(ran, /Command ran from "web"/);
});

test('terminal escape sequences from a peer are stripped before rendering', () => {
  const renderer = createIntercomMessageRenderer();
  const component = renderer(
    message({ content: 'safe \u001b[31mred\u001b[0m and \u001b]0;title\u0007 text' }),
    { expanded: true, outputPad: 0 },
    theme
  );
  const rendered = component.render(120).join('\n');

  assert.doesNotMatch(rendered, /\u001b/);
  assert.match(rendered, /safe .*red.* and .*text/);
});

test('the command card strips escapes from the command text', () => {
  const renderer = createCommandEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-10',
      customType: 'intercom-command',
      timestamp: Date.now(),
      data: {
        at: Date.UTC(2026, 0, 1, 9, 30),
        from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
        command: '/review \u001b[31mred\u001b[0m',
        outcome: 'ran',
      },
    },
    { expanded: false },
    theme
  );

  assert.doesNotMatch(component.render(120).join('\n'), /\u001b/);
});

test('the inbox preview strips escapes from peer text', () => {
  const renderer = createInboxEntryRenderer();
  const component = renderer(
    {
      type: 'custom',
      id: 'entry-11',
      customType: 'intercom-inbox',
      timestamp: Date.now(),
      data: {
        at: Date.now(),
        pending: [
          {
            id: 'env-11',
            from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
            kind: 'message',
            text: '\u001b[31mquestion\u001b[0m',
            receivedAt: Date.now(),
          },
        ],
        queued: [],
        outgoing: [],
      },
    },
    { expanded: false },
    theme
  );

  assert.doesNotMatch(component.render(120).join('\n'), /\u001b/);
});
