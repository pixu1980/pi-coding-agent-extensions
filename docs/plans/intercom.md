# pi-intercom - design and execution plan

Goal: two live pi sessions can talk to each other. One session sends a message,
a prompt, or a slash command; the other receives it in its transcript as
`Message from "<peer>"`, can act on it, and can answer back. The ergonomics
mirror Claude Code's "Message from" notice, adapted to pi's extension API.

## What the host actually offers

Read from the pi 1.7 documentation in the installed host package:

| Host surface | What it gives pi-intercom |
| --- | --- |
| `pi.sendMessage({ customType, content, display, details }, { deliverAs, triggerTurn })` | delivers a peer message as a custom message that participates in LLM context and renders in the transcript |
| `pi.sendUserMessage(text, { deliverAs, expandPromptTemplates })` | delivers a peer prompt, and dispatches a peer slash command when `expandPromptTemplates: true` |
| `pi.registerMessageRenderer()` / `pi.registerEntryRenderer()` | draws the `from` header, and the peer list |
| `pi.registerTool()` | `intercom_peers` and `intercom_send`, so the model can do this without the user typing a command |
| `pi.registerCommand()` | `/intercom` subcommands for the user |
| `session_start` / `session_shutdown` | register and unregister the session, bind and release the socket |
| `session_info_changed` | keep the advertised name in sync with `/name` |
| `agent_start` / `agent_settled` | know whether the session is busy, flush queued commands, answer pending requests |
| `ctx.sessionManager.getSessionId()` / `getBranch()` | identity, and the last assistant text that becomes the answer |
| `pi.extend`-free imports: `node:net`, `node:fs` | the cross-process transport, because a pi extension lives inside one process only |

`pi.events` is an in-process bus, so it cannot reach a second pi process. RPC
mode is a client protocol for driving one pi, not a peer bus. A unix domain
socket plus a file registry is the smallest transport that survives a pi restart
and needs no daemon.

## Shape

```
pi process A                                pi process B
  IntercomService                             IntercomService
    registry record  <-- peers/*.json -->      registry record
    socket  <-- newline JSON envelope -->      socket
      |                                           |
      v                                           v
  planDelivery() -> pi.sendMessage()          planDelivery() -> pi.sendMessage()
                 -> pi.sendUserMessage()                     -> pi.sendUserMessage()
      ^                                           |
      +--------- reply envelope (agent_settled) ---+
```

## Decisions

1. **No daemon.** Every session listens on its own socket and writes its own
   registry record. A send is one connection, one envelope, one ack. Nothing to
   supervise, nothing to leak after `kill -9`; a stale record is pruned by PID
   liveness on the next list.
2. **The registry is the address book.** `~/.pi/agent/intercom/peers/*.json`
   (`getAgentDir()`), one record per live session, mode `0600`. The socket lives
   in a short `/tmp` path because a unix socket path is capped near 100 bytes and
   the agent directory is not.
3. **Inbound is untrusted.** Every delivered envelope carries a header that says
   so. A peer can ask; it cannot grant itself permissions or override the local
   instructions, and the model is told exactly that.
4. **Delivery adapts to the receiver.** Idle: deliver now. Streaming: queue as a
   follow-up, or as a steer when the sender asks. A slash command needs an idle
   session to dispatch, so a busy receiver queues it until `agent_settled`.
5. **Questions get answers.** `replyRequested` makes the receiver answer at
   `agent_settled` with its last assistant text, as a `reply` envelope the
   sender receives as a message. Replies never ask for replies, so the loop
   stops.
6. **Same user only.** Filesystem permissions do the authentication: the
   registry directory is `0700`, records and the socket are `0600`. There is no
   network listener and no secret to rotate. `PI_INTERCOM_ACCEPT` pins
   acceptance, and a sender gets a bounded budget per minute so a loop cannot
   fill a receiver's context.
7. **POSIX only for now.** A named-pipe endpoint was written and dropped in
   review: nobody can verify it here, and an unverified transport is worse than
   an honest refusal.

## Phases

- [x] **P1 - transport and protocol**
  - [x] `_constants.ts`, `_types.ts`, `_paths.ts`
  - [x] `_protocol.ts`: envelope create / parse / validate / model-facing text
  - [x] `_registry.ts`: atomic records, PID-aware pruning
  - [x] `_transport.ts`: newline-JSON server and client with size and time caps
- [x] **P2 - session wiring**
  - [x] `_settings.ts`, `_replies.ts`, `_delivery.ts`
  - [x] `_service.ts`: register, send, accept, dedupe, queue, answer
- [x] **P3 - model and user surfaces**
  - [x] `intercom_peers` / `intercom_send` tools
  - [x] `/intercom` command with subcommands and completions
  - [x] message and peer-list renderers
- [x] **P4 - tests**
  - [x] protocol, paths, registry, transport (real sockets)
  - [x] delivery matrix, reply tracker
  - [x] two-service end-to-end exchange, command queue, auto-answer
  - [x] command and tool surface tests
- [x] **P5 - documentation and gates**
  - [x] README, banner, changelog, ADR 022
  - [x] `pnpm test`, `pnpm test:all`, `pnpm typecheck:all`, `pnpm lint`, `pnpm format:check`
- [x] **P6 - review follow-ups**
  - [x] Per-sender rate limit (12 per minute) with its own refusal
  - [x] `PI_INTERCOM_ACCEPT` is a pin, not a default, and a command cannot override it
  - [x] Outbound `◆ … sent to` card in the sender transcript
  - [x] Windows refused explicitly; the named-pipe path is gone
  - [x] Host baseline moved to the 1.7 line (ADR 023)
- [x] **P7 - presence and inbox**
  - [x] Registry records carry `busy`, republished on `agent_start` / `agent_settled` / `model_select`
  - [x] Peer list and `intercom_peers` show `idle` / `busy` and the model
  - [x] `/intercom inbox` card lists owed answers and held commands
  - [x] An automatic answer leaves a `sent to` card in the answering transcript
- [x] **P8 - reachability probe**
  - [x] `probe` envelope kind, answered by the receiver with its own state and never delivered
  - [x] `/intercom ping <peer>` prints latency, presence and model
  - [x] Probes are rate limited like any other inbound envelope and leave no transcript entry
- [x] **P9 - the session name is the name**
  - [x] The advertised name follows pi's `/name`, so `/intercom name` is optional
  - [x] `/intercom name` is sugar for `pi.setSessionName`, not a separate stored name
  - [x] The name is no longer persisted in the shared settings file, which leaked one session's name to another
  - [x] `PI_INTERCOM_NAME` pins the name and a command reports the pin instead of overriding it
- [x] **P10 - hardening and consolidation**
  - [x] Remote command policy: `safe` denylist by default, `all`/`off`, `PI_INTERCOM_COMMANDS` pin, re-check at flush, `intercom-command` audit entry
  - [x] Sender-side request tracking with TTL and a "no answer" warning; `/intercom requests`
  - [x] `intercom_inbox` tool so the model can see what it owes
  - [x] Broadcast to every live session with per-peer outcomes
  - [x] Heartbeat presence and `stale` records; `PI_INTERCOM_DEBUG` stderr logging
  - [x] DISCLOSURE, `contentPolicy: dual-use`, SECURITY.md section
  - [x] `pnpm smoke`: two real pi processes, end to end
- [x] **P11 - performance, security and privacy audit**
  - [x] Denylist bypass closed: a numbered duplicate (`/intercom:1`) is the same surface
  - [x] Sender must be a live registry record with a matching pid; unknown senders refused
  - [x] Registry and socket directories refused when symlinked, foreign-owned or group/world accessible
  - [x] ANSI/OSC/APC sequences stripped from peer text before rendering
  - [x] Connection cap on the endpoint; shutdown no longer waits for an idle client
  - [x] Bounded rate-limiter map under sender-id rotation; stale peers skipped by broadcast
  - [x] Auto-answer can be withheld (`PI_INTERCOM_AUTOREPLY` / `/intercom autoreply`)
  - [x] Settings file chmodded, debug logs truncated to 120 visible characters
  - [x] README "Privacy", DISCLOSURE and SECURITY.md updated to match

## Out of scope

- Broadcasting to every peer, message history beyond the transcript, or a shared
  task board.
- Authenticating a peer stronger than "same OS user".
- Reaching a session that is not running: a record without a live PID is pruned,
  not delivered later.
- Windows support: the endpoint is POSIX-only until somebody verifies it there.
