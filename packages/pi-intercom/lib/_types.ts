/**
 * pi-intercom - shared types
 *
 * `PeerIdentity` is what travels on the wire; `PeerRecord` is the registry entry
 * that also knows where to reach the peer. Keeping them apart means an envelope
 * never leaks another session's socket path, and a registry record never has to
 * be parsed by the delivery path.
 */

/** What a peer asks the receiver to do with the text. */
export type IntercomKind = 'message' | 'prompt' | 'command';

/** Every kind that can arrive, including the automatic answer and a probe. */
export type EnvelopeKind = IntercomKind | 'reply' | 'probe';

/** How a pending request ended. */
export type ReplyStatus = 'ok' | 'aborted' | 'error';

/** pi's queueing modes, as accepted by `sendMessage` / `sendUserMessage`. */
export type DeliveryMode = 'steer' | 'followUp';

/** Who sent an envelope: enough to name the sender in the transcript. */
export interface PeerIdentity {
  /** Session id, the stable address of a pi session. */
  id: string;
  /** Display name, resolved from settings, the session name, or the cwd. */
  name: string;
  /** Working directory of the sending session. */
  cwd: string;
  /** Process id, used for liveness checks and diagnostics. */
  pid: number;
}

/** Registry record for a live pi session. */
export interface PeerRecord extends PeerIdentity {
  protocol: number;
  sessionId: string;
  socketPath: string;
  model?: string;
  /** Whether the session is inside a run, as of `updatedAt`. */
  busy?: boolean;
  /** Computed on read: the record has not been refreshed, the process may hang. */
  stale?: boolean;
  startedAt: number;
  updatedAt: number;
}

/** One message between sessions. */
export interface IntercomEnvelope {
  protocol: number;
  id: string;
  from: PeerIdentity;
  kind: EnvelopeKind;
  text: string;
  createdAt: number;
  /** Request id this envelope answers, for `kind: "reply"`. */
  replyTo?: string;
  /** The sender wants the receiver's answer when it settles. */
  replyRequested?: boolean;
  /** The sender asks the receiver to steer a streaming turn instead of waiting. */
  steer?: boolean;
  /** Outcome of the request this envelope answers. */
  status?: ReplyStatus;
}

/** What a probe learns about the other session. */
export interface PeerProbe {
  id: string;
  name: string;
  cwd: string;
  pid: number;
  busy?: boolean;
  model?: string;
}

/** Answer to a single envelope, returned over the same connection. */
export interface Ack {
  ok: boolean;
  /** Envelope id, echoed back so the sender can correlate. */
  id?: string;
  error?: string;
  /** Set when the receiver accepted the envelope but held it for later. */
  queued?: boolean;
  /** Present on a successful probe: the receiver's own view of itself. */
  peer?: PeerProbe;
  /** Set when a command envelope was refused by the receiver's policy. */
  refused?: boolean;
}

/**
 * Persisted preferences.
 *
 * The advertised name is deliberately absent: naming a session is what `/name`
 * and `PI_INTERCOM_NAME` already do, and a name stored here would be shared by
 * every session on the machine.
 */
export interface Settings {
  accept?: boolean;
  /** Whether a question is answered automatically at settle. */
  autoreply?: boolean;
}

/** One row of the peer list. */
export type PeerSummary = { record: PeerRecord; self: boolean };

/** How an accepted envelope reaches the local session. */
export type DeliveryChannel = 'message' | 'prompt' | 'command';

/** The concrete pi call to make for an accepted envelope. */
export interface DeliveryPlan {
  channel: DeliveryChannel;
  deliverAs?: DeliveryMode;
  triggerTurn?: boolean;
  expandPromptTemplates?: boolean;
}

/** Outcome of the pure delivery decision. */
export type DeliveryDecision =
  | { action: 'ignore'; reason: string }
  | { action: 'queue'; reason: string }
  | { action: 'deliver'; plan: DeliveryPlan; trackReply: boolean };

/** What a tool or command asks the service to send. */
export interface SendRequest {
  to: string;
  text: string;
  kind?: IntercomKind;
  replyRequested?: boolean;
  deliverAs?: DeliveryMode;
}

/** Result of a probe, with the candidate list when the recipient is ambiguous. */
export interface ProbeResult {
  ok: boolean;
  peer?: PeerRecord;
  peerName?: string;
  latencyMs?: number;
  busy?: boolean;
  model?: string;
  error?: string;
  candidates?: PeerRecord[];
}

/** Result of a send attempt, with the candidate list when ambiguous. */
export interface SendResult {
  ok: boolean;
  peer?: PeerRecord;
  envelopeId?: string;
  queued?: boolean;
  error?: string;
  candidates?: PeerRecord[];
}

/** Details carried by an inbound custom message, used by its renderer. */
export interface MessageDetails {
  id: string;
  kind: EnvelopeKind;
  from: PeerIdentity;
  createdAt: number;
  replyTo?: string;
  status?: ReplyStatus;
}

/** Details carried by the outbound entry. */
export interface SentEntryDetails {
  at: number;
  to: Pick<PeerRecord, 'id' | 'name' | 'cwd'>;
  kind: EnvelopeKind;
  text: string;
  envelopeId: string;
  queued: boolean;
}

/** One owed answer or held command, as the inbox shows it. */
export interface InboxItem {
  id: string;
  from: PeerIdentity;
  kind: EnvelopeKind;
  text: string;
  receivedAt?: number;
}

/** A request this session sent and is still waiting on. */
export interface OutgoingRequest {
  id: string;
  to: Pick<PeerRecord, 'id' | 'name'>;
  kind: IntercomKind;
  text: string;
  sentAt: number;
}

/** Details carried by the inbox card. */
export interface InboxEntryDetails {
  at: number;
  pending: InboxItem[];
  queued: InboxItem[];
  outgoing: OutgoingRequest[];
}

/** Details carried by the audit entry of a remote command. */
export interface CommandAuditDetails {
  at: number;
  from: PeerIdentity;
  command: string;
  outcome: 'ran' | 'queued' | 'refused';
  reason?: string;
}

/** Details carried by the peer-list entry. */
export interface PeersEntryDetails {
  peers: PeerSummary[];
  at: number;
}
