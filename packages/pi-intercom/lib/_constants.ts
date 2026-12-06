/**
 * pi-intercom - constants
 *
 * Every limit lives here so the transport, the registry and the delivery path
 * agree on the same numbers. The byte caps are what keeps a peer from pushing
 * an unbounded payload into another session's context.
 */

/** Wire protocol version. A mismatch is rejected, never coerced. */
export const PROTOCOL_VERSION = 1;

/** Custom message type for an inbound envelope. */
export const MESSAGE_CUSTOM_TYPE = 'intercom-message';

/** Entry type for the peer list card. */
export const PEERS_ENTRY_TYPE = 'intercom-peers';

/** Entry type for the outbound card. */
export const SENT_ENTRY_TYPE = 'intercom-sent';

/** Entry type for the inbox card. */
export const INBOX_ENTRY_TYPE = 'intercom-inbox';

/** Entry type for the audit trail of a remote command. */
export const COMMAND_ENTRY_TYPE = 'intercom-command';

/** Registry layout under the intercom root. */
export const PEERS_DIR = 'peers';
export const SETTINGS_FILE = 'settings.json';

/** Environment overrides, used by the suite and by unusual setups. */
export const ENV_ROOT = 'PI_INTERCOM_DIR';
export const ENV_SOCKET_DIR = 'PI_INTERCOM_SOCKET_DIR';
export const ENV_NAME = 'PI_INTERCOM_NAME';
export const ENV_ACCEPT = 'PI_INTERCOM_ACCEPT';
export const ENV_COMMANDS = 'PI_INTERCOM_COMMANDS';
export const ENV_DEBUG = 'PI_INTERCOM_DEBUG';
export const ENV_AUTOREPLY = 'PI_INTERCOM_AUTOREPLY';

/** Largest envelope accepted or sent, in bytes. */
export const MAX_ENVELOPE_BYTES = 256 * 1024;

/**
 * Largest text kept from a peer, in characters.
 *
 * 32K characters is at most 128 KiB in UTF-8, which leaves room for the header
 * and JSON overhead inside the 256 KiB frame cap. A 64K cap could produce a
 * frame the receiver refuses to parse.
 */
export const MAX_TEXT_CHARS = 32 * 1024;

/** Largest answer sent back for a pending request, in characters. */
export const MAX_REPLY_CHARS = 8 * 1024;

/** Connect and acknowledgement budgets, in milliseconds. */
export const CONNECT_TIMEOUT_MS = 2_000;
export const ACK_TIMEOUT_MS = 5_000;

/** A pending request older than this is dropped instead of answered. */
export const PENDING_REPLY_TTL_MS = 15 * 60 * 1000;

/** A request this session sent is reported unanswered after this long. */
export const OUTGOING_REPLY_TTL_MS = 15 * 60 * 1000;

/** How often a live session republishes its presence, in milliseconds. */
export const HEARTBEAT_MS = 45_000;

/** A record older than this is reported stale: the process is hung, not gone. */
export const STALE_AFTER_MS = 150_000;

/** Inbound envelopes accepted per sender inside one window. */
export const RATE_LIMIT_MAX = 12;

/** Length of the rate-limit window, in milliseconds. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** Pending requests and queued commands kept per session. */
export const MAX_PENDING_REPLIES = 8;
export const MAX_QUEUED_DELIVERIES = 16;

/** Requests this session sent and is still waiting on. */
export const MAX_OUTGOING_REQUESTS = 16;

/** Envelope ids remembered for de-duplication. */
export const MAX_SEEN_IDS = 512;

/** Body lines shown for a collapsed inbound message. */
export const COLLAPSED_BODY_LINES = 6;

/** Registry record fields are clamped to these lengths. */
export const MAX_NAME_CHARS = 64;
export const MAX_ID_CHARS = 128;
export const MAX_CWD_CHARS = 512;
