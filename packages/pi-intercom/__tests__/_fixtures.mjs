/**
 * pi-intercom - test fixtures
 *
 * A recorder for the two pi calls the delivery path makes, and a session
 * context with just the surface the service reads. No terminal, no agent: the
 * suite drives the state machine directly.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { writePeerRecord } from '../lib/_registry.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * @returns a mock ExtensionAPI recording every call
 */
export function createMockPi() {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const messageRenderers = new Map();
  const entryRenderers = new Map();
  const calls = {
    on: [],
    sendMessage: [],
    sendUserMessage: [],
    appendEntry: [],
    registerTool: [],
    registerCommand: [],
    registerMessageRenderer: [],
    registerEntryRenderer: [],
    notify: [],
    setSessionName: [],
  };
  const state = { sessionName: undefined };

  const pi = {
    on(event, handler) {
      calls.on.push([event, handler]);

      if (!handlers.has(event)) {
        handlers.set(event, []);
      }

      handlers.get(event).push(handler);
    },
    registerTool(tool) {
      calls.registerTool.push(tool);
      tools.set(tool.name, tool);
    },
    registerCommand(name, options) {
      calls.registerCommand.push([name, options]);
      commands.set(name, options);
    },
    registerMessageRenderer(type, renderer) {
      calls.registerMessageRenderer.push([type, renderer]);
      messageRenderers.set(type, renderer);
    },
    registerEntryRenderer(type, renderer) {
      calls.registerEntryRenderer.push([type, renderer]);
      entryRenderers.set(type, renderer);
    },
    sendMessage(message, options) {
      calls.sendMessage.push([message, options]);
    },
    sendUserMessage(content, options) {
      calls.sendUserMessage.push([content, options]);
    },
    appendEntry(customType, data) {
      calls.appendEntry.push([customType, data]);
    },
    getSessionName() {
      return state.sessionName;
    },
    setSessionName(name) {
      calls.setSessionName.push(name);
      state.sessionName = name;
    },
  };

  const emit = async (event, payload = {}, ctx) => {
    for (const handler of handlers.get(event) ?? []) {
      await handler(payload, ctx);
    }
  };

  const runCommand = async (name, args = '', ctx) => {
    const options = commands.get(name);

    if (!options) {
      throw new Error(`command "${name}" is not registered`);
    }

    return options.handler(args, ctx);
  };

  const runTool = async (name, params, ctx) => {
    const tool = tools.get(name);

    if (!tool) {
      throw new Error(`tool "${name}" is not registered`);
    }

    return tool.execute('call-1', params, undefined, undefined, ctx ?? makeCtx({ sessionId: 'self' }));
  };

  return { pi, calls, handlers, tools, commands, messageRenderers, entryRenderers, state, emit, runCommand, runTool };
}

/**
 * @param options session identity and state
 * @returns a mock ExtensionContext
 */
export function makeCtx(options = {}) {
  const sessionId = options.sessionId ?? 'session-a';
  const cwd = options.cwd ?? '/tmp/project-a';
  const branch = options.branch ?? [];
  const idle = options.idle ?? true;
  const notifications = options.notifications ?? [];

  return {
    cwd,
    mode: 'tui',
    hasUI: true,
    model: options.model ?? { id: 'model-a' },
    ui: {
      notifications,
      notify(message, type) {
        notifications.push([message, type]);
      },
    },
    isIdle: () => idle,
    sessionManager: {
      getSessionId: () => sessionId,
      getCwd: () => cwd,
      getBranch: () => branch,
      getEntries: () => branch,
      getSessionName: () => options.sessionName,
    },
  };
}

/**
 * A temporary intercom root plus the env that points at it.
 *
 * @param t node:test context, used to clean up
 * @returns env overrides, root, and a cleanup
 */
export function tempEnv(t) {
  const base = mkdtempSync(join(tmpdir(), 'pi-intercom-test-'));
  const root = join(base, 'root');
  const sockets = join(base, 'sockets');
  const env = { PI_INTERCOM_DIR: root, PI_INTERCOM_SOCKET_DIR: sockets };

  t.after(() => rmSync(base, { recursive: true, force: true }));

  return { base, root, sockets, env };
}

/**
 * An assistant entry in the shape `lastAssistantText` reads.
 *
 * @param text assistant text
 * @returns a session entry
 */
export function assistantEntry(text) {
  return {
    type: 'message',
    id: `entry-${text.length}`,
    message: {
      role: 'assistant',
      content: [{ type: 'text', text }],
      timestamp: Date.now(),
    },
  };
}

/**
 * Register a fake live peer, so an inbound envelope from it passes the
 * "sender must be a live registry record" check.
 *
 * @param root intercom root
 * @param options identity overrides
 * @returns the record that was written
 */
export function registerFakePeer(root, options = {}) {
  const id = options.id ?? 'session-sender';
  const record = {
    protocol: 1,
    id,
    sessionId: id,
    name: options.name ?? 'peer',
    cwd: options.cwd ?? `/tmp/${id}`,
    pid: options.pid ?? process.pid,
    socketPath: options.socketPath ?? `/tmp/${id}.sock`,
    startedAt: 1,
    updatedAt: options.updatedAt ?? Date.now(),
    ...(options.busy === undefined ? {} : { busy: options.busy }),
  };

  writePeerRecord(root, record);

  return record;
}
