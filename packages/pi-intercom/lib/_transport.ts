/**
 * pi-intercom - transport
 *
 * One connection carries one envelope: connect, write a JSON line, read an ack
 * line, close. That is enough for request/response between two sessions and it
 * means no connection state survives a crash on either side.
 *
 * The server half accepts at most one frame per connection, caps the frame at
 * `MAX_ENVELOPE_BYTES`, and always answers. The client half never throws: a
 * refused connection, a timeout, or a garbage ack becomes `{ ok: false }`, so
 * the caller can report it as a tool result instead of an extension error.
 *
 * The endpoint is a unix domain socket. Windows is out of scope; the service
 * refuses to start there rather than binding a named pipe it cannot verify.
 */

import { createServer, createConnection, type Server, type Socket } from 'node:net';
import { chmodSync, rmSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { ACK_TIMEOUT_MS, CONNECT_TIMEOUT_MS, MAX_ENVELOPE_BYTES } from './_constants.ts';
import { parseAck, parseEnvelope, serializeEnvelope } from './_protocol.ts';
import { ensureDir } from './_registry.ts';
import type { Ack, IntercomEnvelope } from './_types.ts';

/** How long the server waits for a complete frame before refusing it. */
const SERVER_IDLE_TIMEOUT_MS = 10_000;

/**
 * Concurrent inbound connections. A send is short-lived, so this is generous;
 * it exists so a local loop cannot exhaust file descriptors.
 */
const MAX_CONNECTIONS = 64;

/** A running per-session endpoint. */
export interface IntercomServer {
  socketPath: string;
  close: () => Promise<void>;
}

/** Server configuration. */
export interface ServerOptions {
  socketPath: string;
  onEnvelope: (envelope: IntercomEnvelope) => Promise<Ack> | Ack;
  maxBytes?: number;
}

/** Client configuration. */
export interface SendOptions {
  socketPath: string;
  envelope: IntercomEnvelope;
  connectTimeoutMs?: number;
  ackTimeoutMs?: number;
  maxBytes?: number;
}

/**
 * Whether something already accepts connections at a path.
 *
 * @param socketPath endpoint to probe
 * @param timeoutMs how long to wait for a connect
 * @returns true when a connection succeeded
 */
export function isListening(socketPath: string, timeoutMs = 250): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let socket: Socket;

    const settle = (listening: boolean) => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve(listening);
    };

    try {
      socket = createConnection({ path: socketPath });
    } catch {
      resolve(false);

      return;
    }

    socket.setTimeout(timeoutMs, () => settle(false));
    socket.on('connect', () => settle(true));
    socket.on('error', () => settle(false));
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

/**
 * Bind an endpoint at the session's socket path.
 *
 * A leftover file at the path is removed first: it can only come from a session
 * that died without unregistering, because a live listener would not have left
 * the path free. The socket is chmodded to the owner after `listen`, since the
 * mode passed at bind time follows the umask.
 *
 * @param options endpoint configuration
 * @returns the running server
 */
export async function startServer(options: ServerOptions): Promise<IntercomServer> {
  const maxBytes = options.maxBytes ?? MAX_ENVELOPE_BYTES;
  const socketPath = options.socketPath;

  const directory = dirname(socketPath);
  const parent = dirname(directory);

  // The per-user directory under /tmp is created before the per-session one and
  // is the boundary an unprivileged user could have prepared in advance. It is
  // only checked when it is the default name this extension itself creates.
  if (basename(parent).startsWith('pi-intercom-')) {
    ensureDir(parent);
  }

  ensureDir(directory);

  // Stealing a live endpoint would silently cut the session that owns it: two
  // copies of this extension in one process, or the same session resumed in a
  // second terminal, must be refused rather than take over.
  if (await isListening(socketPath)) {
    throw new Error(`another endpoint is already listening at ${socketPath}`);
  }

  rmSync(socketPath, { force: true });

  const server: Server = createServer();
  const sockets = new Set<Socket>();

  server.maxConnections = MAX_CONNECTIONS;
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    handleConnection(socket, maxBytes, options.onEnvelope);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(socketPath);
  });

  // The endpoint must not keep pi alive after the session is gone.
  server.unref();

  try {
    chmodSync(socketPath, 0o600);
  } catch {
    // A file system without POSIX modes still relies on the 0700 directory.
  }

  let closed = false;

  return {
    socketPath,
    close: async () => {
      if (closed) {
        return;
      }

      closed = true;

      await new Promise<void>((resolve) => {
        server.close(() => resolve());

        // A client that connected and never wrote would otherwise hold the
        // shutdown for the whole idle timeout: net.Server has no
        // closeAllConnections, so the sockets are tracked above.
        for (const socket of sockets) {
          socket.destroy();
        }

        sockets.clear();
      });

      rmSync(socketPath, { force: true });
    },
  };
}

function handleConnection(
  socket: Socket,
  maxBytes: number,
  onEnvelope: (envelope: IntercomEnvelope) => Promise<Ack> | Ack
): void {
  let buffer = '';
  let answered = false;

  const answer = (ack: Ack) => {
    if (answered) {
      return;
    }

    answered = true;

    try {
      socket.end(`${JSON.stringify(ack)}\n`);
    } catch {
      socket.destroy();
    }
  };

  socket.setEncoding('utf8');
  socket.setTimeout(SERVER_IDLE_TIMEOUT_MS, () => answer({ ok: false, error: 'receiver timed out' }));
  socket.on('error', () => socket.destroy());

  socket.on('data', (chunk: string) => {
    if (answered) {
      return;
    }

    buffer += chunk;

    if (Buffer.byteLength(buffer, 'utf8') > maxBytes) {
      answer({ ok: false, error: `envelope exceeds ${maxBytes} bytes` });
      return;
    }

    const newline = buffer.indexOf('\n');

    if (newline === -1) {
      return;
    }

    const parsed = parseEnvelope(buffer.slice(0, newline), maxBytes);

    if (!parsed.ok) {
      answer({ ok: false, error: parsed.error });
      return;
    }

    void Promise.resolve()
      .then(() => onEnvelope(parsed.envelope))
      .then((ack) => answer(ack))
      .catch((error: unknown) => answer({ ok: false, error: errorMessage(error) }));
  });

  socket.on('end', () => {
    if (!answered) {
      answer({ ok: false, error: 'no envelope received' });
    }
  });
}

/**
 * Deliver one envelope to one peer endpoint. Never throws.
 *
 * @param options endpoint, envelope and time budgets
 * @returns the peer's ack, or a failure ack
 */
export function sendEnvelope(options: SendOptions): Promise<Ack> {
  const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  const ackTimeoutMs = options.ackTimeoutMs ?? ACK_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_ENVELOPE_BYTES;

  return new Promise<Ack>((resolve) => {
    let settled = false;
    let buffer = '';
    let socket: Socket;

    const settle = (ack: Ack) => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve(ack);
    };

    try {
      socket = createConnection({ path: options.socketPath });
    } catch (error) {
      resolve({ ok: false, error: errorMessage(error) });

      return;
    }

    socket.setEncoding('utf8');
    socket.setTimeout(connectTimeoutMs, () => settle({ ok: false, error: 'connection timed out' }));

    socket.on('connect', () => {
      socket.setTimeout(ackTimeoutMs, () => settle({ ok: false, error: 'acknowledgement timed out' }));
      socket.write(`${serializeEnvelope(options.envelope)}\n`);
    });

    socket.on('data', (chunk: string) => {
      buffer += chunk;

      if (Buffer.byteLength(buffer, 'utf8') > maxBytes) {
        settle({ ok: false, error: 'acknowledgement exceeds the size cap' });
        return;
      }

      const newline = buffer.indexOf('\n');

      if (newline === -1) {
        return;
      }

      settle(parseAck(buffer.slice(0, newline)));
    });

    socket.on('error', (error: Error) => settle({ ok: false, error: errorMessage(error) }));
    socket.on('close', () => {
      if (!settled) {
        settle({ ok: false, error: 'connection closed before the acknowledgement' });
      }
    });
  });
}
