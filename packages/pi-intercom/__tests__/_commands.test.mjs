/**
 * pi-intercom - `/intercom` command tests
 *
 * The command is the user's side of the same service the tools use, so these
 * tests pin the parsing, the completion and the notify contract.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { INBOX_ENTRY_TYPE, PEERS_ENTRY_TYPE } from '../lib/_constants.ts';
import { parseArgs, registerIntercomCommand, SUBCOMMANDS } from '../lib/_commands.ts';
import { createMockPi, makeCtx } from './_fixtures.mjs';

function fakeService(overrides = {}) {
  const sent = [];
  const service = {
    peers: () => [
      {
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
        self: true,
      },
      {
        record: {
          protocol: 1,
          id: 'session-b',
          sessionId: 'session-b',
          name: 'web',
          cwd: '/tmp/web',
          pid: 2,
          socketPath: '/tmp/b.sock',
          startedAt: 1,
          updatedAt: 2,
          model: 'model-b',
        },
        self: false,
      },
    ],
    async send(request) {
      sent.push(request);

      return { ok: true, peer: this.peers()[1].record, envelopeId: 'env-1' };
    },
    settings: { accept: true },
    identity: { name: 'api' },
    statusLines: () => ['session   session-a', 'name      api'],
    inbox: () => ({ at: 61_000, pending: [], queued: [], outgoing: [] }),
    commandPolicy: 'safe',
    setCommandPolicy: () => ({ ok: true }),
    autoreply: true,
    setAutoreply: () => ({ ok: true }),
    broadcast: async () => [],
    probe: async () => ({
      ok: true,
      peer: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
      peerName: 'web',
      latencyMs: 4,
      busy: false,
      model: 'model-b',
    }),
    setName: () => ({ ok: true }),
    setAccept() {},
    sent,
    ...overrides,
  };

  return service;
}

function register(service) {
  const mock = createMockPi();

  registerIntercomCommand(mock.pi, service);

  return { mock, options: mock.commands.get('intercom') };
}

test('parseArgs reads the subcommand and keeps the message text whole', () => {
  assert.deepEqual(parseArgs(''), { sub: 'peers', tokens: [], rest: '' });
  assert.deepEqual(parseArgs('  SEND api hello there '), {
    sub: 'send',
    tokens: ['api', 'hello', 'there'],
    rest: 'api hello there',
  });
});

test('the command registers with a description and a completion', () => {
  const { options } = register(fakeService());

  assert.match(options.description, /another live pi session/);
  assert.equal(typeof options.getArgumentCompletions, 'function');
});

test('completion offers subcommands for the first word and peers after it', () => {
  const { options } = register(fakeService());

  assert.deepEqual(
    options.getArgumentCompletions('se').map((item) => item.value),
    ['send']
  );
  assert.deepEqual(
    options.getArgumentCompletions('send we').map((item) => item.value),
    ['web']
  );
  assert.equal(options.getArgumentCompletions('zzz'), null);
  assert.equal(options.getArgumentCompletions('send zzz'), null);
});

test('no arguments appends the peer card and notifies a summary', async () => {
  const service = fakeService();
  const { mock, options } = register(service);
  const ctx = makeCtx();

  await options.handler('', ctx);

  assert.equal(mock.calls.appendEntry.length, 1);
  assert.equal(mock.calls.appendEntry[0][0], PEERS_ENTRY_TYPE);
  assert.equal(mock.calls.appendEntry[0][1].peers.length, 2);
  assert.match(ctx.ui.notifications?.at(-1)?.[0] ?? '', /Live pi sessions/);
});

test('peers is the explicit form of the default subcommand', async () => {
  const { mock, options } = register(fakeService());

  await options.handler('peers', makeCtx());

  assert.equal(mock.calls.appendEntry.length, 1);
});

test('send passes the message through as a message', async () => {
  const service = fakeService();
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('send web hello there', ctx);

  assert.deepEqual(service.sent, [{ to: 'web', text: 'hello there', kind: 'message' }]);
  assert.match(ctx.ui.notifications?.at(-1)?.[0] ?? '', /Sent to "web"/);
});

test('prompt and command select their kind', async () => {
  const service = fakeService();
  const { options } = register(service);

  await options.handler('prompt web summarise', makeCtx());
  await options.handler('command web /review src', makeCtx());

  assert.deepEqual(
    service.sent.map((request) => [request.kind, request.text]),
    [
      ['prompt', 'summarise'],
      ['command', '/review src'],
    ]
  );
});

test('ping reports the round trip and the peer state', async () => {
  const { options } = register(fakeService());
  const ctx = makeCtx();

  await options.handler('ping web', ctx);

  const text = ctx.ui.notifications.at(-1)[0];

  assert.match(text, /web/);
  assert.match(text, /4 ms/);
  assert.match(text, /idle/);
  assert.match(text, /model-b/);
});

test('ping reports a failure and needs a recipient', async () => {
  const failed = fakeService({ probe: async () => ({ ok: false, error: 'no session matches "zzz"' }) });
  const failedOptions = register(failed).options;
  const ctx = makeCtx();

  await failedOptions.handler('ping zzz', ctx);
  assert.match(ctx.ui.notifications.at(-1)[0], /no session matches/);

  const usage = makeCtx();
  await register(fakeService()).options.handler('ping', usage);
  assert.match(usage.ui.notifications.at(-1)[0], /usage: \/intercom ping/);
});

test('ask sets the reply flag', async () => {
  const service = fakeService();
  const { options } = register(service);

  await options.handler('ask web what is 2+2?', makeCtx());

  assert.equal(service.sent[0].replyRequested, true);
});

test('a failed send is reported as an error with the candidates', async () => {
  const service = fakeService({
    send: async () => ({ ok: false, error: 'no session matches "zzz"', candidates: [] }),
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('send zzz hello', ctx);

  const [message, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'error');
  assert.match(message, /no session matches/);
});

test('a missing recipient or text is a usage error, not a send', async () => {
  const service = fakeService();
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('send web', ctx);

  assert.equal(service.sent.length, 0);
  assert.match(ctx.ui.notifications.at(-1)[0], /usage: \/intercom send/);
});

test('name shows the current name and sets a new one', async () => {
  const calls = [];
  const service = fakeService({
    setName: (name) => {
      calls.push(name);

      return { ok: true };
    },
  });
  const { options } = register(service);

  const shown = makeCtx();
  await options.handler('name', shown);
  assert.match(shown.ui.notifications.at(-1)[0], /intercom name: api/);

  await options.handler('name frontend', makeCtx());
  assert.deepEqual(calls, ['frontend']);
});

test('a pinned name is reported instead of silently ignored', async () => {
  const service = fakeService({
    setName: () => ({ ok: false, reason: 'PI_INTERCOM_NAME pins the name to "pinned" for this session' }),
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('name other', ctx);

  const [message, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'error');
  assert.match(message, /PI_INTERCOM_NAME pins the name/);
});

test('accept toggles the setting and refuses an unknown value', async () => {
  const accepted = [];
  const service = fakeService({
    setAccept: (value) => {
      accepted.push(value);

      return { ok: true };
    },
    settings: { accept: true },
  });
  const { options } = register(service);
  const bad = makeCtx();

  await options.handler('accept off', makeCtx());
  await options.handler('accept maybe', bad);

  assert.deepEqual(accepted, [false]);
  assert.match(bad.ui.notifications.at(-1)[0], /usage: \/intercom accept on\|off/);
});

test('inbox appends the inbox card and notifies the counts', async () => {
  const service = fakeService({
    inbox: () => ({
      at: 1,
      pending: [
        {
          id: 'env-1',
          from: { id: 'session-b', name: 'web', cwd: '/tmp/web', pid: 2 },
          kind: 'message',
          text: 'question',
          receivedAt: 1,
        },
      ],
      queued: [],
    }),
  });
  const { mock, options } = register(service);
  const ctx = makeCtx();

  await options.handler('inbox', ctx);

  assert.equal(mock.calls.appendEntry[0][0], INBOX_ENTRY_TYPE);
  assert.equal(mock.calls.appendEntry[0][1].pending.length, 1);
  assert.match(ctx.ui.notifications.at(-1)[0], /1 question\(s\), 0 queued/);
});

test('status prints the service lines', async () => {
  const { options } = register(fakeService());
  const ctx = makeCtx();

  await options.handler('status', ctx);

  assert.match(ctx.ui.notifications.at(-1)[0], /session-a/);
});

test('help lists every subcommand', async () => {
  const { options } = register(fakeService());
  const ctx = makeCtx();

  await options.handler('help', ctx);

  const text = ctx.ui.notifications.at(-1)[0];

  for (const entry of SUBCOMMANDS) {
    assert.match(text, new RegExp(entry.name));
  }
});

test('an unknown subcommand explains itself instead of failing silently', async () => {
  const { options } = register(fakeService());
  const ctx = makeCtx();

  await options.handler('frobnicate hello', ctx);

  const [message, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'error');
  assert.match(message, /unknown subcommand "frobnicate"/);
  assert.match(message, /\/intercom/);
});

test('commands shows the policy and sets a new one', async () => {
  const set = [];
  const service = fakeService({
    commandPolicy: 'safe',
    setCommandPolicy: (mode) => {
      set.push(mode);

      return { ok: true };
    },
  });
  const { options } = register(service);

  const shown = makeCtx();
  await options.handler('commands', shown);
  assert.match(shown.ui.notifications.at(-1)[0], /remote commands: safe/);

  await options.handler('commands all', makeCtx());
  assert.deepEqual(set, ['all']);

  const bad = makeCtx();
  await options.handler('commands everything', bad);
  assert.match(bad.ui.notifications.at(-1)[0], /usage: \/intercom commands/);
});

test('a pinned command policy is reported', async () => {
  const service = fakeService({
    setCommandPolicy: () => ({
      ok: false,
      reason: 'PI_INTERCOM_COMMANDS pins remote commands to "off" for this session',
    }),
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('commands all', ctx);

  const [message, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'error');
  assert.match(message, /PI_INTERCOM_COMMANDS pins/);
});

test('requests lists what is still unanswered', async () => {
  const service = fakeService({
    inbox: () => ({
      at: 121_000,
      pending: [],
      queued: [],
      outgoing: [{ id: 'a', to: { id: 's', name: 'web' }, kind: 'message', text: 'status?', sentAt: 1_000 }],
    }),
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('requests', ctx);

  const text = ctx.ui.notifications.at(-1)[0];

  assert.match(text, /Unanswered requests/);
  assert.match(text, /"web" \(message, 2m\): status\?/);
});

test('requests says so when everything was answered', async () => {
  const { options } = register(fakeService());
  const ctx = makeCtx();

  await options.handler('requests', ctx);

  assert.match(ctx.ui.notifications.at(-1)[0], /No request is waiting/);
});

test('broadcast sends to every peer and reports the summary', async () => {
  const sent = [];
  const service = fakeService({
    broadcast: async (text) => {
      sent.push(text);

      return [
        { peer: { name: 'web' }, result: { ok: true } },
        { peer: { name: 'docs' }, result: { ok: false, error: 'refused' } },
      ];
    },
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('broadcast all hands', ctx);

  assert.deepEqual(sent, ['all hands']);

  const [text, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'warning');
  assert.match(text, /Broadcast to 2 session\(s\): 1 delivered/);
  assert.match(text, /docs: failed: refused/);
});

test('broadcast without text is a usage error', async () => {
  const sent = [];
  const service = fakeService({
    broadcast: async (text) => {
      sent.push(text);

      return [];
    },
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('broadcast', ctx);

  assert.deepEqual(sent, []);
  assert.match(ctx.ui.notifications.at(-1)[0], /usage: \/intercom broadcast/);
});

test('autoreply shows the preference and sets a new one', async () => {
  const set = [];
  const service = fakeService({
    autoreply: true,
    setAutoreply: (value) => {
      set.push(value);

      return { ok: true };
    },
  });
  const { options } = register(service);

  const shown = makeCtx();
  await options.handler('autoreply', shown);
  assert.match(shown.ui.notifications.at(-1)[0], /automatically: yes/);

  await options.handler('autoreply off', makeCtx());
  assert.deepEqual(set, [false]);

  const bad = makeCtx();
  await options.handler('autoreply maybe', bad);
  assert.match(bad.ui.notifications.at(-1)[0], /usage: \/intercom autoreply/);
});

test('a pinned autoreply preference is reported', async () => {
  const service = fakeService({
    setAutoreply: () => ({ ok: false, reason: 'PI_INTERCOM_AUTOREPLY pins automatic answers to off for this session' }),
  });
  const { options } = register(service);
  const ctx = makeCtx();

  await options.handler('autoreply on', ctx);

  const [message, type] = ctx.ui.notifications.at(-1);

  assert.equal(type, 'error');
  assert.match(message, /PI_INTERCOM_AUTOREPLY pins/);
});
