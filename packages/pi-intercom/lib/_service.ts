/**
 * pi-intercom - service
 *
 * The session-scoped half of the extension: it owns this session's registry
 * record and socket, resolves peers, sends envelopes, and turns accepted
 * inbound envelopes into pi calls.
 *
 * Everything that can be pure lives in the sibling modules; this file is the
 * wiring, plus the small amount of state a session needs (settings, pending
 * questions, queued commands, seen ids).
 */

import { basename } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  COMMAND_ENTRY_TYPE,
  HEARTBEAT_MS,
  MAX_NAME_CHARS,
  MAX_OUTGOING_REQUESTS,
  MAX_QUEUED_DELIVERIES,
  MAX_SEEN_IDS,
  OUTGOING_REPLY_TTL_MS,
  PROTOCOL_VERSION,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  SENT_ENTRY_TYPE,
} from './_constants.ts';
import { executeDelivery, planDelivery, type DeliveryTarget } from './_delivery.ts';
import {
  isProcessAlive,
  listPeerRecords,
  readPeerRecord,
  removePeerRecord,
  updatePeerRecord,
  writePeerRecord,
} from './_registry.ts';
import { intercomRoot, socketPath as resolveSocketPath } from './_paths.ts';
import { checkRemoteCommand, envCommandPolicy, type CommandPolicyMode } from './_policy.ts';
import { RateLimiter } from './_rate.ts';
import { createEnvelope, describeEnvelope, sanitizeLabel } from './_protocol.ts';
import { lastAssistantText, PendingReplyTracker } from './_replies.ts';
import { envAccept, envAutoreply, envName, loadSettings, resolveSettings, saveSettings } from './_settings.ts';
import { sendEnvelope, startServer, type IntercomServer } from './_transport.ts';
import type {
  Ack,
  CommandAuditDetails,
  InboxEntryDetails,
  IntercomEnvelope,
  IntercomKind,
  OutgoingRequest,
  PeerProbe,
  PeerRecord,
  ProbeResult,
  PeerSummary,
  ReplyStatus,
  SendRequest,
  SendResult,
  SentEntryDetails,
  Settings,
} from './_types.ts';

/** Constructor options, every environment-dependent input injectable. */
export interface ServiceOptions {
  pi: ExtensionAPI;
  env?: NodeJS.ProcessEnv;
  /** Target platform; Windows is refused because its endpoint is unverified. */
  platform?: NodeJS.Platform;
  now?: () => number;
  isAlive?: (pid: number) => boolean;
  log?: (message: string) => void;
  /** Inbound budget per sender, overridable for tests. */
  rateLimit?: { max: number; windowMs: number };
  /** Default remote command policy; the environment pins it when it sets one. */
  commandPolicy?: CommandPolicyMode;
}

/** Session identity resolved at `session_start`. */
interface SessionState {
  id: string;
  name: string;
  cwd: string;
  model?: string;
  startedAt: number;
  socketPath: string;
}

/** Peer resolution outcome. */
type PeerResolution = { peer: PeerRecord } | { error: string; candidates?: PeerRecord[] };

const GONE_ERRORS = ['ENOENT', 'ECONNREFUSED', 'connection closed'];

export class IntercomService {
  readonly #pi: ExtensionAPI;
  readonly #env: NodeJS.ProcessEnv;
  readonly #platform: NodeJS.Platform;
  readonly #now: () => number;
  readonly #isAlive: (pid: number) => boolean;
  readonly #log: (message: string) => void;
  readonly #limiter: RateLimiter;
  readonly #target: DeliveryTarget;
  readonly #pending = new PendingReplyTracker();
  readonly #queued: IntercomEnvelope[] = [];
  readonly #seen = new Map<string, string | null>();
  readonly #seenOrder: string[] = [];
  readonly #outgoing = new Map<string, OutgoingRequest>();
  readonly #commandPolicyOption?: CommandPolicyMode;

  #root?: string;
  #settings: Settings = {};
  #pinnedAccept?: boolean;
  #pinnedName?: string;
  #pinnedPolicy?: CommandPolicyMode;
  #pinnedAutoreply?: boolean;
  #policy: CommandPolicyMode = 'safe';
  #autoreply = true;
  #heartbeat?: ReturnType<typeof setInterval>;
  #session?: SessionState;
  #server?: IntercomServer;
  #ctx?: ExtensionContext;
  #busy = false;

  constructor(options: ServiceOptions) {
    this.#pi = options.pi;
    this.#target = {
      sendMessage: (message, sendOptions) => this.#pi.sendMessage(message, sendOptions),
      sendUserMessage: (content, sendOptions) => this.#pi.sendUserMessage(content, sendOptions),
    };
    this.#env = options.env ?? process.env;
    this.#platform = options.platform ?? process.platform;
    this.#now = options.now ?? Date.now;
    this.#isAlive = options.isAlive ?? isProcessAlive;
    this.#log = options.log ?? (() => {});
    this.#limiter = new RateLimiter({
      max: options.rateLimit?.max ?? RATE_LIMIT_MAX,
      windowMs: options.rateLimit?.windowMs ?? RATE_LIMIT_WINDOW_MS,
    });
    this.#commandPolicyOption = options.commandPolicy;
  }

  /** @returns the intercom root, resolved lazily so tests can set the env first */
  get root(): string {
    this.#root ??= intercomRoot(this.#env);

    return this.#root;
  }

  /** @returns this session's identity, once started */
  get identity(): SessionState | undefined {
    return this.#session;
  }

  /** @returns the persisted and environment-resolved settings */
  get settings(): Settings {
    return { ...this.#settings };
  }

  /** @returns how many questions the session still owes an answer */
  get pendingReplies(): number {
    return this.#pending.size;
  }

  /** @returns how many commands are waiting for an idle session */
  get queuedCommands(): number {
    return this.#queued.length;
  }

  /**
   * Register the session and bind its endpoint.
   *
   * The endpoint is bound before the record is written, so the registry only
   * ever advertises a session that can actually be reached.
   *
   * @param ctx the session context
   */
  async start(ctx: ExtensionContext): Promise<void> {
    this.#ctx = ctx;

    if (this.#platform === 'win32') {
      this.#log('pi-intercom does not support Windows yet');
      this.#notify('intercom is unavailable: Windows is not supported yet', 'error');

      return;
    }

    this.#settings = resolveSettings(loadSettings(this.root), this.#env);
    this.#pinnedAccept = envAccept(this.#env);
    this.#pinnedName = envName(this.#env);
    this.#pinnedPolicy = envCommandPolicy(this.#env);
    this.#policy = this.#pinnedPolicy ?? this.#commandPolicyOption ?? 'safe';
    this.#pinnedAutoreply = envAutoreply(this.#env);
    this.#autoreply = this.#pinnedAutoreply ?? this.#settings.autoreply ?? true;

    const sessionId = ctx.sessionManager.getSessionId();
    const cwd = ctx.cwd || ctx.sessionManager.getCwd() || process.cwd();
    const session: SessionState = {
      id: sessionId,
      name: this.#resolveName(ctx, cwd),
      cwd,
      ...(ctx.model?.id ? { model: ctx.model.id } : {}),
      startedAt: this.#now(),
      socketPath: resolveSocketPath(this.root, sessionId, this.#env),
    };

    this.#session = session;

    if (this.#server) {
      const previous = this.#server;

      this.#server = undefined;
      await previous.close();
    }

    try {
      this.#server = await startServer({
        socketPath: session.socketPath,
        onEnvelope: (envelope) => this.handleInbound(envelope),
      });
    } catch (error) {
      this.#server = undefined;
      this.#log(`intercom could not bind ${session.socketPath}: ${String(error)}`);
      this.#notify(`intercom is unavailable: ${error instanceof Error ? error.message : String(error)}`, 'error');

      return;
    }

    this.#busy = false;

    try {
      this.#writeRecord();
    } catch (error) {
      const server = this.#server;

      this.#server = undefined;
      this.#log(`intercom could not register ${session.id}: ${String(error)}`);
      this.#notify('intercom is listening but could not register itself; peers will not see it', 'error');

      if (server) {
        await server.close();
      }

      return;
    }

    this.#startHeartbeat();

    if (this.#settings.accept === false) {
      this.#notify('intercom is listening but not accepting messages (/intercom accept on)', 'info');
    }
  }

  /**
   * Release the endpoint and its record. Called for every shutdown reason,
   * including `/reload` and session replacement, where the runtime that owns
   * this instance is torn down.
   */
  async stop(): Promise<void> {
    const session = this.#session;

    this.#pending.clear();
    this.#queued.length = 0;
    this.#seen.clear();
    this.#seenOrder.length = 0;
    this.#limiter.clear();
    this.#outgoing.clear();
    this.#stopHeartbeat();

    if (this.#server) {
      const server = this.#server;

      this.#server = undefined;
      await server.close();
    }

    if (session) {
      removePeerRecord(this.root, session.id);
    }

    this.#session = undefined;
  }

  /**
   * Record whether the agent is running, used when no context is available to
   * ask directly.
   *
   * @param busy whether a run is active
   */
  setBusy(busy: boolean): void {
    if (this.#busy === busy) {
      return;
    }

    this.#busy = busy;

    if (this.#session) {
      try {
        updatePeerRecord(this.root, this.#session.id, { busy }, { now: this.#now });
      } catch (error) {
        this.#log(`intercom could not publish its presence: ${String(error)}`);
      }
    }
  }

  /** @returns whether the session looks idle right now */
  isIdle(): boolean {
    if (this.#busy) {
      return false;
    }

    const idle = this.#ctx?.isIdle?.();

    return idle ?? true;
  }

  /**
   * Re-resolve the advertised name after a rename.
   *
   * @param ctx the session context
   */
  refreshName(ctx: ExtensionContext): void {
    if (!this.#session) {
      return;
    }

    this.#ctx = ctx;

    const name = this.#resolveName(ctx, this.#session.cwd);

    if (name === this.#session.name) {
      return;
    }

    this.#session.name = name;
    updatePeerRecord(this.root, this.#session.id, { name }, { now: this.#now });
  }

  /**
   * Republish the active model after `/model` or a model cycle.
   *
   * @param modelId the model id the session now uses
   */
  refreshModel(modelId: string | undefined): void {
    if (!this.#session || !modelId || modelId === this.#session.model) {
      return;
    }

    this.#session.model = modelId;
    updatePeerRecord(this.root, this.#session.id, { model: modelId }, { now: this.#now });
  }

  /** @returns the effective remote command policy */
  get commandPolicy(): CommandPolicyMode {
    return this.#policy;
  }

  /**
   * Change how much a peer may run on this session. `PI_INTERCOM_COMMANDS` pins
   * the mode when it sets one, and this call cannot override that pin.
   *
   * @param mode the new policy
   * @returns whether it was applied, with the reason when it was not
   */
  setCommandPolicy(mode: CommandPolicyMode): { ok: boolean; reason?: string } {
    if (this.#pinnedPolicy && this.#pinnedPolicy !== mode) {
      return {
        ok: false,
        reason: `PI_INTERCOM_COMMANDS pins remote commands to "${this.#pinnedPolicy}" for this session`,
      };
    }

    this.#policy = mode;

    return { ok: true };
  }

  /**
   * Requests this session sent and has not heard back about.
   *
   * @returns the outstanding requests, oldest first
   */
  outgoingRequests(): OutgoingRequest[] {
    return [...this.#outgoing.values()];
  }

  /**
   * Send the same envelope to every other live session.
   *
   * @param text the message
   * @param kind message, prompt or command
   * @returns one outcome per peer, in peer-list order
   */
  async broadcast(
    text: string,
    kind: IntercomKind = 'message'
  ): Promise<Array<{ peer: PeerRecord; result: SendResult }>> {
    const peers = this.peers()
      .filter((peer) => !peer.self)
      .map((peer) => peer.record);
    const outcomes: Array<{ peer: PeerRecord; result: SendResult }> = [];

    for (const peer of peers) {
      if (peer.stale) {
        outcomes.push({ peer, result: { ok: false, peer, error: 'stale: no heartbeat from this session' } });

        continue;
      }

      outcomes.push({ peer, result: await this.#dispatch(peer, { to: peer.id, text, kind }) });
    }

    return outcomes;
  }

  /**
   * The answers this session owes and the commands it is holding.
   *
   * @returns the inbox card contents
   */
  inbox(): InboxEntryDetails {
    const now = this.#now();

    this.#expireOutgoing(now);

    return {
      at: now,
      outgoing: this.outgoingRequests(),
      pending: this.#pending.list(now).map(({ envelope, receivedAt }) => ({
        id: envelope.id,
        from: envelope.from,
        kind: envelope.kind,
        text: envelope.text,
        receivedAt,
      })),
      queued: this.#queued.map((envelope) => ({
        id: envelope.id,
        from: envelope.from,
        kind: envelope.kind,
        text: envelope.text,
      })),
    };
  }

  /**
   * List live sessions, this one included.
   *
   * @returns peers, self flagged
   */
  peers(): PeerSummary[] {
    const selfId = this.#session?.id;

    return listPeerRecords(this.root, { isAlive: this.#isAlive }).map((record) => ({
      // This session's own record is refreshed by its heartbeat; a stale flag on
      // it would only mean the event loop was busy, which is not news.
      record: record.id === selfId ? { ...record, stale: false } : record,
      self: record.id === selfId,
    }));
  }

  /**
   * Send an envelope to a peer resolved by id, name or cwd fragment.
   *
   * @param request recipient, text and intent
   * @returns the outcome, with candidates when the recipient is ambiguous
   */
  async send(request: SendRequest): Promise<SendResult> {
    const text = request.text.trim();

    if (!text) {
      return { ok: false, error: 'the message is empty' };
    }

    const resolution = this.#resolvePeer(request.to);

    if ('error' in resolution) {
      return {
        ok: false,
        error: resolution.error,
        ...(resolution.candidates ? { candidates: resolution.candidates } : {}),
      };
    }

    return this.#dispatch(resolution.peer, { ...request, text });
  }

  /**
   * Send a probe to a peer and report the round trip. A probe delivers nothing
   * to the other session: it only proves the endpoint is reachable and reports
   * the receiver's own view of its state.
   *
   * @param to recipient, resolved like `send`
   * @returns the round trip, or the reason it failed
   */
  async probe(to: string): Promise<ProbeResult> {
    const session = this.#session;

    if (!session) {
      return { ok: false, error: 'intercom is not running for this session' };
    }

    const resolution = this.#resolvePeer(to);

    if ('error' in resolution) {
      return {
        ok: false,
        error: resolution.error,
        ...(resolution.candidates ? { candidates: resolution.candidates } : {}),
      };
    }

    const peer = resolution.peer;
    const startedAt = this.#now();
    const envelope = createEnvelope({
      from: { id: session.id, name: session.name, cwd: session.cwd, pid: process.pid },
      kind: 'probe',
      text: 'probe',
      now: startedAt,
    });

    const ack = await sendEnvelope({ socketPath: peer.socketPath, envelope });

    if (!ack.ok) {
      if (GONE_ERRORS.some((needle) => ack.error?.includes(needle))) {
        removePeerRecord(this.root, peer.sessionId);
      }

      return { ok: false, peer, peerName: peer.name, error: ack.error ?? 'the peer did not answer the probe' };
    }

    return {
      ok: true,
      peer,
      peerName: ack.peer?.name ?? peer.name,
      latencyMs: this.#now() - startedAt,
      ...(ack.peer?.busy !== undefined ? { busy: ack.peer.busy } : {}),
      ...(ack.peer?.model ? { model: ack.peer.model } : {}),
    };
  }

  /**
   * Accept or refuse one inbound envelope. This is the socket server's handler,
   * so it must always answer.
   *
   * @param envelope a validated envelope
   * @returns the ack sent back over the connection
   */
  async handleInbound(envelope: IntercomEnvelope): Promise<Ack> {
    const session = this.#session;

    if (!session) {
      return { ok: false, error: 'this session is shutting down' };
    }

    // A repeated id gets the first answer again: a peer retrying a refused send
    // must not learn that it succeeded, and a delivered envelope must not be
    // delivered twice.
    if (this.#seen.has(envelope.id)) {
      const refusal = this.#seen.get(envelope.id);

      return refusal ? { ok: false, error: refusal } : { ok: true, id: envelope.id };
    }

    // A probe answers with this session's own view of itself and is never
    // delivered: it must not pollute the transcript.
    if (envelope.kind === 'probe') {
      if (this.#rateLimited(envelope.from.id)) {
        const reason = 'too many messages from this session; retry in a minute';

        this.#rememberId(envelope.id, reason);

        return { ok: false, error: reason };
      }

      this.#rememberId(envelope.id);

      return { ok: true, id: envelope.id, peer: this.#peerProbe(session) };
    }

    if (!this.#senderIsLive(envelope)) {
      this.#log(`refused an envelope from unknown sender ${envelope.from.id} (pid ${envelope.from.pid})`);

      return {
        ok: false,
        error: 'unknown sender session: the peer is not registered, or its pid does not match its record',
      };
    }

    if (this.#rateLimited(envelope.from.id)) {
      const reason = 'too many messages from this session; retry in a minute';

      this.#rememberId(envelope.id, reason);

      return { ok: false, error: reason };
    }

    if (envelope.kind === 'command') {
      const check = checkRemoteCommand(envelope.text, this.#policy);

      if (!check.allowed) {
        const reason = check.reason ?? 'the command is refused';

        this.#rememberId(envelope.id, reason);
        this.#auditCommand(envelope, 'refused', reason);
        this.#notify(`intercom refused a command from "${envelope.from.name}": ${reason}`, 'warning');
        this.#log(`refused command "${this.#brief(envelope.text)}" from ${envelope.from.id}: ${reason}`);

        return { ok: false, error: reason, refused: true };
      }
    }

    if (envelope.kind === 'reply' && envelope.replyTo) {
      this.#outgoing.delete(envelope.replyTo);
    }

    const decision = planDelivery({
      envelope,
      idle: this.isIdle(),
      accept: this.#settings.accept !== false,
      selfId: session.id,
    });

    if (decision.action === 'ignore') {
      this.#rememberId(envelope.id, decision.reason);
      this.#notify(`intercom refused ${describeEnvelope(envelope)}: ${decision.reason}`, 'warning');

      return { ok: false, error: decision.reason };
    }

    if (decision.action === 'queue') {
      if (this.#queued.length >= MAX_QUEUED_DELIVERIES) {
        const reason = 'too many queued commands';

        this.#rememberId(envelope.id, reason);

        return { ok: false, error: reason };
      }

      this.#rememberId(envelope.id);
      this.#queued.push(envelope);
      this.#auditCommand(envelope, 'queued');

      return { ok: true, id: envelope.id, queued: true };
    }

    if (decision.trackReply) {
      this.#pending.add(envelope, this.#now());
    }

    try {
      executeDelivery(this.#target, envelope, decision.plan);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    this.#rememberId(envelope.id);

    if (envelope.kind === 'command') {
      this.#auditCommand(envelope, 'ran');
      this.#notify(`intercom ran a command from "${envelope.from.name}"`, 'info');
    }

    return { ok: true, id: envelope.id };
  }

  /**
   * Run after the agent settles: dispatch commands that were held for an idle
   * session, then answer the questions this session owes.
   *
   * @param ctx the settled session context
   * @param aborted whether the run was aborted
   */
  async onSettled(ctx: ExtensionContext, aborted: boolean): Promise<void> {
    this.#ctx = ctx;
    this.setBusy(false);

    // Questions that arrived during this run are answered by its result. A
    // queued command is dispatched below, and its own answer is deferred to the
    // settle of the run it starts, so it is tracked after this drain.
    const due = this.#pending.drain(this.#now());

    this.#expireOutgoing(this.#now());

    while (this.#queued.length > 0) {
      const envelope = this.#queued.shift();

      if (!envelope) {
        break;
      }

      const check = checkRemoteCommand(envelope.text, this.#policy);

      if (!check.allowed) {
        this.#auditCommand(envelope, 'refused', check.reason);
        this.#log(`dropped queued command "${this.#brief(envelope.text)}": ${check.reason}`);

        continue;
      }

      this.#pending.add(envelope, this.#now());

      try {
        this.#auditCommand(envelope, 'ran');
        executeDelivery(this.#target, envelope, {
          channel: 'command',
          expandPromptTemplates: true,
        });
      } catch (error) {
        this.#log(`intercom could not run a queued command: ${String(error)}`);
      }
    }

    if (due.length === 0) {
      return;
    }

    if (!this.#autoreply) {
      this.#notify(
        `intercom: ${due.length} answer(s) withheld because automatic answers are off (/intercom autoreply on)`,
        'warning'
      );
      this.#log(`${due.length} answer(s) withheld: autoreply is off`);

      return;
    }

    const session = this.#session;

    if (!session) {
      return;
    }

    const status: ReplyStatus = aborted ? 'aborted' : 'ok';
    const answer = lastAssistantText(ctx.sessionManager.getBranch()) ?? '(the session produced no text)';
    const records = new Map(
      listPeerRecords(this.root, { isAlive: this.#isAlive }).map((record) => [record.id, record] as const)
    );

    for (const request of due) {
      const target = records.get(request.envelope.from.id);

      if (!target) {
        this.#log(`intercom could not answer ${request.envelope.from.id}: the peer is gone`);
        continue;
      }

      const reply = createEnvelope({
        from: { id: session.id, name: session.name, cwd: session.cwd, pid: process.pid },
        kind: 'reply',
        text: answer,
        replyTo: request.envelope.id,
        status,
        now: this.#now(),
      });

      const ack = await sendEnvelope({ socketPath: target.socketPath, envelope: reply });

      if (ack.ok) {
        this.#recordSent(target, reply, false);
      } else {
        this.#log(`intercom could not answer "${target.name}": ${ack.error ?? 'unknown error'}`);
      }
    }
  }

  /**
   * Change whether inbound envelopes are accepted. The environment pins the
   * value when it sets one, and a command cannot override that pin.
   *
   * @param accept the new preference
   * @returns whether the change was applied, with the reason when it was not
   */
  setAccept(accept: boolean): { ok: boolean; reason?: string } {
    if (this.#pinnedAccept !== undefined && this.#pinnedAccept !== accept) {
      return {
        ok: false,
        reason: `PI_INTERCOM_ACCEPT pins acceptance to ${this.#pinnedAccept ? 'on' : 'off'} for this session`,
      };
    }

    this.#settings = { ...this.#settings, accept };
    saveSettings(this.root, this.#settings);

    return { ok: true };
  }

  /** @returns whether a question is answered automatically at settle */
  get autoreply(): boolean {
    return this.#autoreply;
  }

  /**
   * Change whether a question is answered automatically. `PI_INTERCOM_AUTOREPLY`
   * pins the value when it sets one.
   *
   * @param autoreply the new preference
   * @returns whether it was applied, with the reason when it was not
   */
  setAutoreply(autoreply: boolean): { ok: boolean; reason?: string } {
    if (this.#pinnedAutoreply !== undefined && this.#pinnedAutoreply !== autoreply) {
      return {
        ok: false,
        reason: `PI_INTERCOM_AUTOREPLY pins automatic answers to ${this.#pinnedAutoreply ? 'on' : 'off'} for this session`,
      };
    }

    this.#autoreply = autoreply;
    this.#settings = { ...this.#settings, autoreply };
    saveSettings(this.root, this.#settings);

    return { ok: true };
  }

  /**
   * Rename the session. The name is pi's own session name, so `/name`, the
   * session selector and this command all agree, and nothing is shared with
   * another session on the machine.
   *
   * `PI_INTERCOM_NAME` pins the name when it sets one, and a command cannot
   * override that pin.
   *
   * @param name the new name
   * @returns whether the change was applied, with the reason when it was not
   */
  setName(name: string): { ok: boolean; reason?: string } {
    const clean = sanitizeLabel(name, MAX_NAME_CHARS);

    if (!clean) {
      return { ok: false, reason: 'a name needs at least one visible character' };
    }

    if (this.#pinnedName) {
      return {
        ok: false,
        reason: `PI_INTERCOM_NAME pins the name to "${this.#pinnedName}" for this session`,
      };
    }

    try {
      this.#pi.setSessionName(clean);
    } catch (error) {
      this.#log(`intercom could not rename the session: ${String(error)}`);
    }

    if (this.#session) {
      this.#session.name = clean;
      updatePeerRecord(this.root, this.#session.id, { name: clean }, { now: this.#now });
    }

    return { ok: true };
  }

  /**
   * Human-readable status for `/intercom status`.
   *
   * @returns one line per fact
   */
  statusLines(): string[] {
    const session = this.#session;

    if (!session) {
      return ['intercom is not active for this session'];
    }

    return [
      `session   ${session.id}`,
      `name      ${session.name}`,
      `cwd       ${session.cwd}`,
      `model     ${session.model ?? 'unknown'}`,
      `state     ${this.#busy ? 'busy' : 'idle'}`,
      `socket    ${session.socketPath}`,
      `accepting ${this.#settings.accept === false ? 'no' : 'yes'}`,
      `commands  ${this.#policy}${this.#pinnedPolicy ? ' (pinned)' : ''}`,
      `autoreply ${this.#autoreply ? 'yes' : 'no'}${this.#pinnedAutoreply !== undefined ? ' (pinned)' : ''}`,
      `requests  ${this.#outgoing.size} awaiting an answer`,
      `peers     ${this.peers().filter((peer) => !peer.self).length} other session(s)`,
      `pending   ${this.#pending.size} question(s), ${this.#queued.length} queued command(s)`,
    ];
  }

  #writeRecord(): void {
    const session = this.#session;

    if (!session) {
      return;
    }

    const record: PeerRecord = {
      protocol: PROTOCOL_VERSION,
      id: session.id,
      sessionId: session.id,
      name: session.name,
      cwd: session.cwd,
      pid: process.pid,
      socketPath: session.socketPath,
      ...(session.model ? { model: session.model } : {}),
      busy: this.#busy,
      startedAt: session.startedAt,
      updatedAt: this.#now(),
    };

    writePeerRecord(this.root, record);
  }

  /**
   * The name this session advertises: the environment pin, then pi's own
   * session name from `/name`, then a directory-and-id fallback that is unique
   * per session even when two sessions share a working directory.
   *
   * @param ctx the session context
   * @param cwd the working directory
   * @returns a non-empty name
   */
  #resolveName(ctx: ExtensionContext, cwd: string): string {
    if (this.#pinnedName) {
      return this.#pinnedName;
    }

    const sessionName = sanitizeLabel(this.#pi.getSessionName?.(), MAX_NAME_CHARS);

    if (sessionName) {
      return sessionName;
    }

    const directory = basename(cwd) || 'session';
    const suffix = ctx.sessionManager.getSessionId().slice(0, 4);

    return sanitizeLabel(`${directory}:${suffix}`, MAX_NAME_CHARS);
  }

  #resolvePeer(to: string): PeerResolution {
    const query = to.trim();

    if (!query) {
      return { error: 'no recipient given' };
    }

    const peers = listPeerRecords(this.root, { isAlive: this.#isAlive }).filter(
      (record) => record.id !== this.#session?.id
    );

    if (peers.length === 0) {
      return { error: 'no other pi session is running' };
    }

    const lowered = query.toLowerCase();
    const tiers: Array<(record: PeerRecord) => boolean> = [
      (record) => record.id === query,
      (record) => record.name.toLowerCase() === lowered,
      (record) => record.id.startsWith(query),
      (record) => record.name.toLowerCase().includes(lowered),
      (record) => record.cwd.toLowerCase().includes(lowered),
    ];

    for (const matches of tiers) {
      const hits = peers.filter(matches);

      if (hits.length === 1) {
        return { peer: hits[0] };
      }

      if (hits.length > 1) {
        return { error: `"${query}" matches ${hits.length} sessions`, candidates: hits };
      }
    }

    return { error: `no session matches "${query}"`, candidates: peers };
  }

  /**
   * Send one envelope to an already resolved peer.
   *
   * @param peer the recipient record
   * @param request text and intent
   * @returns the outcome
   */
  async #dispatch(peer: PeerRecord, request: SendRequest & { text: string }): Promise<SendResult> {
    const session = this.#session;

    if (!session) {
      return { ok: false, error: 'intercom is not running for this session' };
    }

    const envelope = createEnvelope({
      from: { id: session.id, name: session.name, cwd: session.cwd, pid: process.pid },
      kind: request.kind ?? 'message',
      text: request.text,
      now: this.#now(),
      ...(request.replyRequested ? { replyRequested: true } : {}),
      ...(request.deliverAs === 'steer' ? { steer: true } : {}),
    });

    const ack = await sendEnvelope({ socketPath: peer.socketPath, envelope });

    if (ack.ok) {
      this.#recordSent(peer, envelope, ack.queued === true);

      if (envelope.replyRequested) {
        this.#trackOutgoing(peer, envelope);
      }

      return { ok: true, peer, envelopeId: envelope.id, ...(ack.queued ? { queued: true } : {}) };
    }

    if (GONE_ERRORS.some((needle) => ack.error?.includes(needle))) {
      removePeerRecord(this.root, peer.sessionId);
    }

    return {
      ok: false,
      peer,
      error: ack.error ?? 'the peer did not acknowledge the message',
    };
  }

  /**
   * Remember a question this session asked, so an answer can be correlated and
   * silence can be reported.
   *
   * @param peer the recipient
   * @param envelope the request
   */
  #trackOutgoing(peer: PeerRecord, envelope: IntercomEnvelope): void {
    while (this.#outgoing.size >= MAX_OUTGOING_REQUESTS) {
      const oldest = this.#outgoing.keys().next();

      if (oldest.done) {
        break;
      }

      this.#outgoing.delete(oldest.value);
    }

    this.#outgoing.set(envelope.id, {
      id: envelope.id,
      to: { id: peer.id, name: peer.name },
      kind: envelope.kind === 'reply' || envelope.kind === 'probe' ? 'message' : envelope.kind,
      text: envelope.text,
      sentAt: envelope.createdAt,
    });
  }

  /**
   * Report the questions nobody answered and forget them.
   *
   * @param now current time
   */
  #expireOutgoing(now: number): void {
    for (const [id, request] of this.#outgoing) {
      if (now - request.sentAt <= OUTGOING_REPLY_TTL_MS) {
        continue;
      }

      this.#outgoing.delete(id);

      const minutes = Math.max(1, Math.round((now - request.sentAt) / 60_000));

      this.#notify(`intercom: no answer from "${request.to.name}" after ${minutes}m`, 'warning');
      this.#log(`request ${id} to ${request.to.name} expired unanswered`);
    }
  }

  /**
   * Append the audit entry for a remote command, so the transcript records who
   * asked for it even when the command itself leaves no message.
   *
   * @param envelope the command envelope
   * @param outcome what happened to it
   * @param reason why it was refused, when it was
   */
  #auditCommand(envelope: IntercomEnvelope, outcome: CommandAuditDetails['outcome'], reason?: string): void {
    const details: CommandAuditDetails = {
      at: this.#now(),
      from: envelope.from,
      command: envelope.text,
      outcome,
      ...(reason ? { reason } : {}),
    };

    try {
      this.#pi.appendEntry(COMMAND_ENTRY_TYPE, details);
    } catch (error) {
      this.#log(`intercom could not audit a command: ${String(error)}`);
    }
  }

  /** Keep the registry record fresh so a hung process is visible as stale. */
  #startHeartbeat(): void {
    this.#stopHeartbeat();

    const timer = setInterval(() => this.#publishPresence(), HEARTBEAT_MS);

    timer.unref?.();
    this.#heartbeat = timer;
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = undefined;
    }
  }

  #publishPresence(): void {
    const session = this.#session;

    if (!session) {
      return;
    }

    this.#expireOutgoing(this.#now());

    try {
      if (!updatePeerRecord(this.root, session.id, { busy: this.#busy }, { now: this.#now })) {
        this.#writeRecord();
      }
    } catch (error) {
      this.#log(`intercom could not refresh its record: ${String(error)}`);
    }
  }

  /**
   * This session's own state, as a probe reports it.
   *
   * @param session the current session
   * @returns identity plus presence and model
   */
  #peerProbe(session: SessionState): PeerProbe {
    return {
      id: session.id,
      name: session.name,
      cwd: session.cwd,
      pid: process.pid,
      busy: !this.isIdle(),
      ...(session.model ? { model: session.model } : {}),
    };
  }

  /**
   * Whether a sender exhausted its inbound budget for the current window.
   *
   * @param senderId session id of the sender
   * @returns true when the envelope must be refused
   */
  #rateLimited(senderId: string): boolean {
    return !this.#limiter.allow(senderId, this.#now());
  }

  /**
   * Whether an envelope claims an identity that a live registry record backs.
   *
   * The sender supplies `from`, so without this check any local process could
   * present a fresh id per envelope: it would dodge the per-sender rate limit,
   * and its name would enter another session's transcript unbacked. The check
   * is one file read, and it fails closed.
   *
   * @param envelope inbound envelope
   * @returns true when a record exists for that id and both pids agree
   */
  #senderIsLive(envelope: IntercomEnvelope): boolean {
    const record = readPeerRecord(this.root, envelope.from.id);

    if (!record) {
      return false;
    }

    if (record.pid !== envelope.from.pid) {
      return false;
    }

    if (!this.#isAlive(record.pid)) {
      removePeerRecord(this.root, envelope.from.id);

      return false;
    }

    return true;
  }

  /**
   * A short, single-line form of a peer-provided text, for diagnostics.
   *
   * @param text raw text
   * @returns at most 120 visible characters
   */
  #brief(text: string): string {
    return sanitizeLabel(text, 120);
  }

  /**
   * Append the outbound card the sender reads in its own transcript.
   *
   * @param peer the resolved recipient
   * @param envelope the envelope that was acknowledged
   * @param queued whether the receiver held it for later
   */
  #recordSent(peer: PeerRecord, envelope: IntercomEnvelope, queued: boolean): void {
    const details: SentEntryDetails = {
      at: this.#now(),
      to: { id: peer.id, name: peer.name, cwd: peer.cwd },
      kind: envelope.kind,
      text: envelope.text,
      envelopeId: envelope.id,
      queued,
    };

    try {
      this.#pi.appendEntry(SENT_ENTRY_TYPE, details);
    } catch (error) {
      this.#log(`intercom could not record an outbound envelope: ${String(error)}`);
    }
  }

  #rememberId(id: string, refusal?: string): void {
    if (this.#seen.has(id)) {
      return;
    }

    this.#seen.set(id, refusal ?? null);
    this.#seenOrder.push(id);

    while (this.#seenOrder.length > MAX_SEEN_IDS) {
      const oldest = this.#seenOrder.shift();

      if (oldest) {
        this.#seen.delete(oldest);
      }
    }
  }

  #notify(message: string, type: 'info' | 'warning' | 'error'): void {
    try {
      this.#ctx?.ui?.notify?.(message, type);
    } catch {
      // A notify that fails must never turn into a refused envelope.
    }
  }
}
