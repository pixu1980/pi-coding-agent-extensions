/**
 * pi-intercom - end-to-end smoke test
 *
 * Two real pi processes, one extension, a throwaway root: the checks a unit
 * test cannot make, because they need two live sessions and pi's own command
 * dispatch. Nothing here calls a model: every prompt is one of this
 * extension's commands, so the run costs nothing and needs no credentials.
 *
 *   pnpm smoke
 *
 * Exits non-zero on the first failed check, printing what the two sessions saw.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const extensionPath = join(packageRoot, 'index.ts');
const base = mkdtempSync(join(tmpdir(), 'pi-intercom-smoke-'));
const env = {
  ...process.env,
  PI_INTERCOM_DIR: join(base, 'root'),
  PI_INTERCOM_SOCKET_DIR: join(base, 'sockets'),
  PI_INTERCOM_NAME: '',
  PI_INTERCOM_ACCEPT: '',
  PI_INTERCOM_COMMANDS: '',
  PI_INTERCOM_DEBUG: '',
};

const children = [];
let requestId = 0;

function start(name) {
  const child = spawn(
    'pi',
    [
      '--mode',
      'rpc',
      '--no-session',
      '--no-extensions',
      '--no-skills',
      '--no-prompt-templates',
      '--no-themes',
      '--no-context-files',
      '--no-mcp',
      '--no-builtin-tools',
      '--extension',
      extensionPath,
    ],
    {
      cwd: base,
      env: { ...env, PI_INTERCOM_NAME: name },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );

  const session = { name, child, records: [], error: undefined, buffer: '' };

  children.push(session);

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    session.buffer += chunk;

    let newline = session.buffer.indexOf('\n');

    while (newline !== -1) {
      const line = session.buffer.slice(0, newline);

      session.buffer = session.buffer.slice(newline + 1);

      if (line.trim()) {
        try {
          session.records.push(JSON.parse(line));
        } catch {
          session.error = `non-JSON output: ${line.slice(0, 200)}`;
        }
      }

      newline = session.buffer.indexOf('\n');
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    session.error = String(chunk).trim();
  });

  child.on('error', (error) => {
    session.error = error.message;
  });

  return session;
}

function send(session, record) {
  session.child.stdin.write(`${JSON.stringify(record)}\n`);
}

async function prompt(session, message) {
  requestId += 1;

  const id = `req-${requestId}`;

  send(session, { id, type: 'prompt', message });

  await waitFor(
    () => session.records.some((record) => record.type === 'response' && record.id === id && record.success),
    `${session.name} accepts "${message}"`
  );
}

function notifications(session) {
  return session.records
    .filter((record) => record.type === 'extension_ui_request' && typeof record.message === 'string')
    .map((record) => record.message);
}

function entries(session, customType) {
  return session.records
    .filter((record) => record.type === 'entry_appended' && record.entry?.customType === customType)
    .map((record) => record.entry.data);
}

function messages(session) {
  return session.records.filter((record) => record.type === 'message_end' && record.message?.role === 'custom');
}

async function waitFor(predicate, label, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(`timed out: ${label}`);
}

function check(label, condition, detail) {
  if (!condition) {
    throw new Error(`${label}${detail ? `\n  ${detail}` : ''}`);
  }

  console.log(`  ok  ${label}`);
}

function dump(sessions) {
  for (const session of sessions) {
    console.error(`\n[${session.name}] error: ${session.error ?? 'none'}`);
    console.error(`[${session.name}] notifications: ${JSON.stringify(notifications(session).slice(-6))}`);
    console.error(`[${session.name}] events: ${JSON.stringify(session.records.map((record) => record.type).slice(-8))}`);
  }
}

async function shutdown(sessions) {
  for (const session of sessions) {
    session.child.stdin.end();
  }

  await new Promise((resolve) => setTimeout(resolve, 800));

  for (const session of sessions) {
    session.child.kill();
  }
}

const alpha = start('alpha');
const beta = start('beta');

try {
  const peersDir = join(env.PI_INTERCOM_DIR, 'peers');

  await waitFor(() => {
    try {
      return readdirSync(peersDir).length === 2;
    } catch {
      return false;
    }
  }, 'both sessions register their endpoint');

  console.log('pi-intercom smoke');

  await prompt(alpha, '/intercom peers');

  await waitFor(() => entries(alpha, 'intercom-peers').length > 0, 'alpha lists its peers');

  const peers = entries(alpha, 'intercom-peers').at(-1).peers;

  check('peers lists both live sessions', peers.length === 2, `got ${JSON.stringify(peers.map((peer) => peer.record.name))}`);
  check(
    'the peer list marks this session as self',
    peers.filter((peer) => peer.self).length === 1
  );

  await prompt(alpha, '/intercom ping beta');
  await waitFor(
    () => notifications(alpha).some((message) => /"beta" answered in/.test(message)),
    'alpha probes beta'
  );
  check('ping reports a round trip with the peer state', true);

  await prompt(alpha, '/intercom command beta /intercom help');
  await waitFor(
    () => notifications(alpha).some((message) => /session-control/.test(message)),
    'a session-control command is refused'
  );
  check('safe mode refuses a session-control command from a peer', true);
  check(
    'the refusal is recorded on the receiving session',
    entries(beta, 'intercom-command').some((entry) => entry.outcome === 'refused')
  );

  await prompt(beta, '/intercom commands all');
  await waitFor(
    () => notifications(beta).some((message) => /remote commands: all/.test(message)),
    'beta widens its command policy'
  );
  check('the command policy can be widened at runtime', true);

  await prompt(alpha, '/intercom command beta /intercom ping alpha');
  await waitFor(
    () => notifications(beta).some((message) => /"alpha" answered in/.test(message)),
    'beta dispatches the command from alpha'
  );
  check('a remote command is dispatched in the receiving session', true);
  check(
    'the dispatched command is audited as run',
    entries(beta, 'intercom-command').some((entry) => entry.outcome === 'ran')
  );

  await prompt(alpha, '/intercom status');
  await waitFor(
    () => notifications(alpha).some((message) => /commands\s+safe/.test(message)),
    'alpha prints its status'
  );
  check('status reports the command policy', true);
  check('no message ever reached the model', messages(alpha).length === 0 && messages(beta).length === 0);

  const report = notifications(alpha).find((message) => /"beta" answered in/.test(message));

  console.log(`\nping output: ${report}`);

  await shutdown([alpha, beta]);

  const remaining = (() => {
    try {
      return readdirSync(peersDir).length;
    } catch {
      return 0;
    }
  })();

  check('a clean shutdown removes both records', remaining === 0, `${remaining} record(s) left`);
  console.log('\nsmoke ok');
  process.exit(0);
} catch (error) {
  console.error(`\nsmoke failed: ${error instanceof Error ? error.message : String(error)}`);
  dump([alpha, beta]);
  await shutdown([alpha, beta]);
  process.exit(1);
} finally {
  rmSync(base, { recursive: true, force: true });
}
