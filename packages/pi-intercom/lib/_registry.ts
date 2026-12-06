/**
 * pi-intercom - registry
 *
 * The address book: one JSON record per live session under `peers/`, written
 * when the session starts and removed when it shuts down. A record whose
 * process is gone is pruned on read, which is what keeps a crashed or killed
 * pi from becoming a permanently unreachable peer.
 *
 * Writes are atomic (temp file, then rename) because two sessions list the
 * directory while a third is registering. Records and the directory are
 * owner-only: same-user is the trust boundary of the whole extension.
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { MAX_CWD_CHARS, MAX_ID_CHARS, MAX_NAME_CHARS, PROTOCOL_VERSION, STALE_AFTER_MS } from './_constants.ts';
import { peerFile, peersDir } from './_paths.ts';
import { sanitizeLabel } from './_protocol.ts';
import type { PeerRecord } from './_types.ts';

/** Directory and file modes for owner-only state. */
export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

/** Injectable time and liveness, so tests never depend on a real process. */
export interface RegistryOptions {
  isAlive?: (pid: number) => boolean;
  now?: () => number;
}

/**
 * Create a directory with the given mode, then enforce it.
 *
 * This is a security boundary, not a convenience: the socket directory lives in
 * `/tmp`, where another user can pre-create a path. A symlink, a directory owned
 * by somebody else, or a directly writable directory would hand the endpoint to
 * that user, so each is refused with an error instead of used.
 *
 * @param directory absolute path
 * @param mode permission bits
 */
export function ensureDir(directory: string, mode: number = DIR_MODE): void {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;

  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true, mode });
  }

  const stats = lstatSync(directory);

  if (stats.isSymbolicLink()) {
    throw new Error(`${directory} is a symlink, refusing to use it`);
  }

  if (!stats.isDirectory()) {
    throw new Error(`${directory} exists and is not a directory`);
  }

  if (uid !== undefined && stats.uid !== uid) {
    throw new Error(`${directory} is owned by uid ${stats.uid}, not ${uid}`);
  }

  if (uid !== undefined && (stats.mode & 0o077) !== 0) {
    try {
      chmodSync(directory, mode);
    } catch {
      // Fall through to the check below, which reports the real problem.
    }

    const tightened = lstatSync(directory);

    if ((tightened.mode & 0o077) !== 0) {
      throw new Error(`${directory} is group or world accessible`);
    }
  }
}

/**
 * Whether a process is still runnable.
 *
 * @param pid process id
 * @returns true when the process exists, false when it does not
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user, which is
    // still alive for our purposes.
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate a registry record read from disk.
 *
 * @param value parsed JSON
 * @returns the record, or null when it is unusable
 */
export function validatePeerRecord(value: unknown): PeerRecord | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = sanitizeLabel(value.id, MAX_ID_CHARS);
  const sessionId = sanitizeLabel(value.sessionId, MAX_ID_CHARS);
  const socketPath = typeof value.socketPath === 'string' ? value.socketPath.trim() : '';
  const pid = value.pid;

  if (!id || !sessionId || !socketPath) {
    return null;
  }

  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }

  return {
    protocol: typeof value.protocol === 'number' ? value.protocol : PROTOCOL_VERSION,
    id,
    sessionId,
    name: sanitizeLabel(value.name, MAX_NAME_CHARS) || 'peer',
    cwd: sanitizeLabel(value.cwd, MAX_CWD_CHARS),
    pid,
    socketPath,
    ...(typeof value.model === 'string' && value.model.trim()
      ? { model: sanitizeLabel(value.model, MAX_NAME_CHARS) }
      : {}),
    ...(typeof value.busy === 'boolean' ? { busy: value.busy } : {}),
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : 0,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
  };
}

/**
 * Persist a session record. The rename is what makes a reader see either the
 * previous record or the new one, never a half-written file.
 *
 * @param root intercom root
 * @param record the record to write
 */
export function writePeerRecord(root: string, record: PeerRecord): void {
  const directory = peersDir(root);

  ensureDir(directory);

  const target = peerFile(root, record.sessionId);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;

  try {
    writeFileSync(temporary, `${JSON.stringify(record)}\n`, { mode: FILE_MODE });
    try {
      chmodSync(temporary, FILE_MODE);
    } catch {
      // Windows: ACLs inherit, and chmod on a file is a no-op there.
    }
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Remove a session record, ignoring a record that is already gone.
 *
 * @param root intercom root
 * @param sessionId pi session id
 */
export function removePeerRecord(root: string, sessionId: string): void {
  rmSync(peerFile(root, sessionId), { force: true });
}

/**
 * Read one session record.
 *
 * @param root intercom root
 * @param sessionId pi session id
 * @returns the record, or null when absent or unusable
 */
export function readPeerRecord(root: string, sessionId: string): PeerRecord | null {
  const file = peerFile(root, sessionId);

  if (!existsSync(file)) {
    return null;
  }

  try {
    return validatePeerRecord(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

/**
 * List live peers, pruning records whose process is gone. A record that cannot
 * be parsed is pruned too: the only writer is this extension, so an unusable
 * file is debris, not data.
 *
 * @param root intercom root
 * @param options liveness and clock overrides
 * A record whose process is alive but whose `updatedAt` is older than the
 * heartbeat window is marked stale: the process hangs rather than exiting, and
 * a delivery to it would sit in a queue nobody reads.
 *
 * @returns live records, most recently updated first
 */
export function listPeerRecords(root: string, options: RegistryOptions = {}): PeerRecord[] {
  const directory = peersDir(root);
  const alive = options.isAlive ?? isProcessAlive;
  const now = options.now?.() ?? Date.now();

  if (!existsSync(directory)) {
    return [];
  }

  const records: PeerRecord[] = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue;
    }

    const file = join(directory, entry.name);
    let record: PeerRecord | null = null;

    try {
      record = validatePeerRecord(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      record = null;
    }

    if (record === null || !alive(record.pid)) {
      rmSync(file, { force: true });
      continue;
    }

    records.push({ ...record, stale: now - record.updatedAt > STALE_AFTER_MS });
  }

  return records.sort((left, right) => right.updatedAt - left.updatedAt);
}

/**
 * Touch a record so its `updatedAt` reflects the latest name or model change.
 *
 * @param root intercom root
 * @param sessionId pi session id
 * @param patch fields to change
 * @param options clock override
 * @returns the updated record, or null when the record is gone
 */
export function updatePeerRecord(
  root: string,
  sessionId: string,
  patch: Partial<Pick<PeerRecord, 'name' | 'model' | 'socketPath' | 'cwd' | 'busy'>>,
  options: RegistryOptions = {}
): PeerRecord | null {
  const record = readPeerRecord(root, sessionId);

  if (record === null) {
    return null;
  }

  const updated: PeerRecord = {
    ...record,
    ...patch,
    updatedAt: options.now?.() ?? Date.now(),
  };

  writePeerRecord(root, updated);

  return updated;
}
