# 022: Give every pi session a socket endpoint and a registry record for inter-session messaging

- **Date**: 2026-12-06
- **Status**: accepted
- **Tags**: pi-intercom, transport, ipc, unix-socket, registry, security, architecture
- **Author**: Emiliano Pisu <pisuemiliano.1980@gmail.com>

## Context

pi has no cross-process channel: pi.events is in-process, RPC mode drives one pi rather than linking two, and an extension runs inside a single pi process. Two pi sessions therefore had no way to send each other a message, a prompt, or a slash command, while the same request existed as Claude Code's "Message from" notice. The extension also has to work after a crash, without a supervisable daemon.

## Decision

Each session binds its own unix domain socket whose short /tmp path respects the ~100-byte socket limit, and writes one owner-only JSON record per session under getAgentDir()/intercom/peers/. A send is one connection carrying one newline-delimited JSON envelope and one ack line. Records are pruned by PID liveness, so a killed pi never becomes a permanent peer. Inbound envelopes are modelled as untrusted peer requests: delivery states that in fixed text the sender cannot control, a message or prompt is queued as a follow-up while the receiver streams, and a slash command is held until agent_settled because pi loses expandPromptTemplates once text is queued. Questions are answered automatically at agent_settled with the receiver's last assistant text, and replies never request replies.

## Consequences

Buys: no daemon to supervise, no port, no shared mutable state beyond the registry, and a crash on either side is recovered by PID pruning; the receiver decides how a peer interrupts it; and registry directory 0700 plus records and socket 0600 make same-user the trust boundary. Costs: a session that is not running cannot receive anything; Windows is refused rather than guessed, because nobody has verified a named-pipe endpoint there; a second instance for a session id that is already listening refuses to bind rather than stealing the endpoint; and a peer slash command bypasses the model, so the extension can only notify that it ran.

## What would end this

pi ships a supported inter-session or broadcast primitive, or somebody verifies the transport on Windows and the refusal is replaced by a tested named-pipe path.

## Alternatives Considered

1. A long-lived broker daemon owning one socket: rejected because it needs supervision, adds a single point of failure, and outlives the sessions it serves after a crash.
1. Watching sessions JSONL files and appending an entry: rejected because it cannot trigger a turn, cannot dispatch a slash command, and races the session writer.
1. Driving the other session through RPC mode: rejected because it requires the peer to have been started as an RPC child and does not apply to two interactive sessions.
1. tmux send-keys into another pane: rejected because it depends on tmux, types into an editor, and cannot acknowledge delivery.
