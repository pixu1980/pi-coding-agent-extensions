<p align="center">
  <img src="./lib/banner.svg" alt="pi-intercom - two sessions, one wire" width="1100">
</p>

# pi-intercom

Talk between two live [pi](https://pi.dev) sessions. One session sends a message,
a prompt, or a slash command; the other sees it in its transcript as
`◆ Message from "<peer>"`, can act on it, and can answer back. It is the same
idea as Claude Code's "Message from" notice, built on pi's extension API.

No server, no port, no daemon: every pi process listens on its own unix socket
and writes a record into a shared registry. macOS and Linux are supported;
Windows is not, yet (see [Limitations](#limitations)).

## Features

- **Peer discovery** - `intercom_peers` and `/intercom` list every running pi session with its name, working directory, model and session id
- **The name is the session name** - a session already named with `/name` is advertised under that name; `/intercom name` is optional and is just sugar for `/name`
- **Three ways to send** - a message that starts a turn, a prompt that arrives as user input, or a slash command the peer dispatches
- **Questions and answers** - `waitForReply` / `/intercom ask` makes the peer answer with its next assistant text once its run settles
- **Both sides in the transcript** - an inbound envelope is a `◆ Message from` card, an outbound one is a `◆ … sent to` card
- **Presence** - the peer list shows `idle` or `busy` and the active model, republished on every run and on `/model`
- **Inbox** - `/intercom inbox` (and the `intercom_inbox` tool) lists the questions this session still owes, the commands it is holding and the requests it sent that are still unanswered
- **Bounded remote commands** - a `safe` policy refuses session-control names, configuration and `skill:` commands by default, audits every remote command in the transcript, and `PI_INTERCOM_COMMANDS` pins the mode
- **Broadcast** - `/intercom broadcast <text>` reaches every live session and reports each outcome
- **Never interrupts by accident** - while the peer is streaming, a message is queued as a follow-up; a slash command waits for an idle session
- **Survives a crash** - the registry is pruned by PID liveness, so a killed pi never becomes a permanent dead peer
- **Owner-only and rate limited** - registry directory `0700`, records and socket `0600`, no network listener, and 12 envelopes per sender per minute
- **Untrusted by construction** - every delivered envelope tells the model the text came from another session and cannot change its instructions or grant permissions

## Install

```bash
pi install npm:@pixu1980/pi-intercom
```

Then start two pi sessions, in two terminals or two tmux panes.

## Usage

```
/intercom                       list the live sessions
/intercom send web hello        send a message
/intercom prompt web summarise  send it as a user prompt there
/intercom command web /review   run a slash command there
/intercom ask web what changed? ask, and get the answer back
/intercom ping web              prove the wire and read its state
/intercom name api              rename this session (same as /name api)
/intercom accept off            refuse inbound messages for now
/intercom autoreply off         stop answering questions automatically
/intercom commands safe         what a peer may run here (all|safe|off)
/intercom inbox                 what this session owes and holds
/intercom requests              what this session asked and nobody answered
/intercom broadcast status?     the same message to every live session
/intercom status                endpoint, name, state, accept, policy, counters
```

The model can do the same without a command:

```
intercom_peers                  who is running
intercom_send to=web message="ship the transport" waitForReply=true
intercom_inbox                  what is owed, held, or still unanswered
```

A peer is resolved by session id, id prefix, exact name, name fragment, or a
fragment of its working directory. An ambiguous match is refused with the
candidate list rather than guessed.

### Check that two sessions talk

In two terminals, both running `pi`:

```
# terminal A                          # terminal B
/intercom name alpha                  /intercom name beta
/intercom peers                       /intercom peers
/intercom ping beta                   /intercom ping alpha
/intercom send beta can you hear me?  # the message appears here as
                                      # ◆ Message from "alpha"
                                      
/intercom inbox                       /intercom ask alpha yes or no?
/intercom status                      # the answer arrives as
                                      # ◆ Reply from "alpha"
```

`ping` is the diagnostic that does not touch the other session's context: it
opens the socket, gets an ack carrying that session's own state, and prints the
round trip. If it fails, the reason is one of: a different `PI_INTERCOM_DIR` or
`PI_INTERCOM_SOCKET_DIR` in the two processes, a different OS user, a session
that is not running, or `/intercom accept off` on the receiver.

## How it works

```
pi session A                                  pi session B
  IntercomService                               IntercomService
    peers/<hash>.json   <-- registry -->          peers/<hash>.json
    /tmp/.../s<hash>.sock  -- envelope -->        /tmp/.../s<hash>.sock
          |                                            |
    planDelivery -> pi.sendMessage / sendUserMessage   (same)
          ^                                            |
          +---------- reply envelope at agent_settled --+
```

- The registry lives under `~/.pi/agent/intercom/`, resolved through pi's own
  `getAgentDir()`, and can be moved with `PI_INTERCOM_DIR`.
- Sockets live in a short `/tmp/pi-intercom-<user>/` path because a unix socket
  address is capped near 100 bytes.
- One connection carries one envelope: newline-delimited JSON in, one ack line
  out, then the connection closes. Envelopes are capped at 256 KiB and text at
  32K characters, so a text of four-byte characters still fits the frame.
- `session_start` binds the endpoint and writes the record; `session_shutdown`
  removes both. `agent_start` / `agent_settled` drive the busy state, the held
  command queue, and the answers, and republish presence in the registry;
  `model_select` republishes the model.
- A sender gets at most 12 envelopes per minute per recipient; beyond that the
  receiver refuses with "too many messages from this session" instead of letting
  a runaway loop fill its context.

### Delivery rules

| Peer state | `message` | `prompt` | `command` |
| --- | --- | --- | --- |
| idle | custom message, starts a turn | user message, starts a turn | dispatched immediately |
| streaming | custom message, queued as a follow-up | user message, queued as a follow-up | held until `agent_settled` |

A sender can ask to interrupt instead of waiting: `deliverAs: "steer"` (or
`steer: true` on the wire) makes a streaming receiver take the message after the
current assistant turn rather than after the whole run. A slash command still
waits for an idle session, because pi cannot dispatch a queued command.

A reply is always a custom message. It never asks for a reply, so one question
is one round trip. A question sent with a slash command is answered after the
run that command starts, not by the run that was holding it.

## Configuration

| Variable | Meaning |
| --- | --- |
| `PI_INTERCOM_DIR` | Intercom root (registry and settings) |
| `PI_INTERCOM_SOCKET_DIR` | Directory for the per-session socket |
| `PI_INTERCOM_NAME` | Pins the advertised name for this process, overriding `/name` and `/intercom name` |
| `PI_INTERCOM_ACCEPT` | `off` refuses inbound envelopes |
| `PI_INTERCOM_COMMANDS` | `safe` (default), `all`, or `off`; pins what a peer may run here |
| `PI_INTERCOM_AUTOREPLY` | `off` stops the automatic answer at settle |
| `PI_INTERCOM_DEBUG` | `1` logs transport and delivery diagnostics to stderr |

The advertised name is resolved in this order:

1. `PI_INTERCOM_NAME`, when set: a pin a command cannot override
2. pi's own session name, set with `/name` or with `/intercom name`
3. `<directory>:<session-id prefix>`, which is unique even when two sessions
   share a working directory

`/intercom name` calls pi's `setSessionName`, so the name appears in pi's session
selector and status surfaces too, and nothing is shared with another session.
Only `/intercom accept` persists, to `<root>/settings.json`. `PI_INTERCOM_ACCEPT`
is a pin, not a default: `/intercom accept` reports it and refuses to override
it for that session.

`PI_INTERCOM_COMMANDS` and `PI_INTERCOM_AUTOREPLY` are pins the same way: the
matching command reports the pin and refuses to override it for that session.

## Security

Same OS user is the trust boundary. The registry directory is owner-only and
its records and socket are owner-only, so another user cannot register a peer or
connect to one. There is no TCP listener and no token to rotate.

A peer's text is still untrusted input for the model. Every delivery says so in
fixed text the sender cannot control, and the renderer flattens control
characters in a sender-supplied name.

A slash command from a peer does not pass through the model at all: pi dispatches
it as if it had been typed. That is why the default policy is `safe`, which
refuses session-control names (`intercom`, `sessions`, `projects`, `mcp`,
`handoff`, `reload`, `model`, `settings`, `trust`, …), configuration and
credential commands, and `skill:` commands; the full list lives in
`lib/_policy.ts`. Every command that is refused, held or run leaves an
`intercom-command` audit entry in the transcript. `/intercom commands off`
refuses them all, `/intercom commands all` removes the filter, and
`/intercom accept off` refuses everything, messages included.

Three more properties of the channel:

- **A sender must be a live session.** An inbound envelope is accepted only when
  its `from.id` has a registry record and the pid in the envelope matches that
  record. An unknown or mismatched sender is refused, so a local process cannot
  rotate ids to dodge the per-sender budget or put an unbacked name into the
  transcript. A message whose sender shut down between sending and delivery is
  therefore refused, not delivered.
- **Peer text cannot drive the terminal.** ANSI, OSC and APC sequences are
  stripped from a peer's message, command and preview before rendering, so a
  peer cannot repaint the transcript.
- **The directories are checked, not assumed.** The registry and socket
  directories are created `0700` and refused when they are a symlink, are owned
  by another uid, or stay group/world accessible after a `chmod`. The socket
  directory lives under `/tmp`, which is exactly where another user could have
  prepared a path.

The full capability statement is in [DISCLOSURE](./DISCLOSURE).

## Privacy

- A peer message is stored in the session as a custom message, so it travels
  with everything else the session contains: a session export, `/share`, or a
  copied transcript includes it. Nothing is written anywhere else.
- A question with `waitForReply` is answered with the receiver's **last
  assistant text**, up to 8K characters, without a keystroke. That is the one
  place where the extension sends content on its own: `/intercom autoreply off`
  or `PI_INTERCOM_AUTOREPLY=off` stops it, and the pending question is then
  reported as withheld instead of answered.
- The peer list exposes each session's working directory, model, name and
  session id to both the user and the model (`intercom_peers`). That is the
  feature; it is also a map of the projects you have open.
- With `PI_INTERCOM_DEBUG=1`, diagnostics go to stderr on demand: socket path,
  refused commands (truncated to 120 visible characters), expired requests and
  registry failures. Nothing is logged by default and nothing is written to a
  file.
- The registry records carry the pid, cwd and model of each live session, are
  owner-only, and are pruned when the process is gone.

## Limitations

- A session that is not running cannot receive anything; its record is pruned.
- If the same session id is already listening (the session resumed in a second
  terminal, or two copies loaded with `-e`), the second instance refuses to bind
  and says so instead of stealing the endpoint.
- There is no message history beyond the transcript.
- A question sent as a slash command that pi handles without starting a run has
  no assistant text to answer with; the pending request expires unread.
- Presence is a heartbeat: each session refreshes its record every 45 seconds and
  a record not refreshed for 150 seconds is reported `stale`. A broadcast skips a
  stale peer instead of waiting for its acknowledgement timeout. Liveness is
  still checked by PID, so a killed pi is pruned immediately and a hung one is
  visible rather than invincible.
- A message in flight when its sender shuts down is refused as an unknown
  sender: the record is removed before the envelope is accepted.
- Windows is not supported yet. The extension refuses to start there and says
  so, instead of binding an endpoint whose behaviour nobody has verified.

## Development

```bash
pnpm install
pnpm test        # unit and integration, in-process
pnpm smoke       # two real pi processes, end to end
pnpm typecheck
```

`pnpm smoke` runs `pi` with `--no-extensions -e ./index.ts`, so it tests this
working tree. Use the same flags when you work locally: with the package also
installed globally, `pi -e .` would load two copies and the second would refuse
to bind the endpoint of the first.

The extension pins the host it is tested against at the repository's documented
baseline (pi 1.7.0) and declares `@earendil-works/pi-*` and `typebox` as peers,
never as bundled dependencies.

## License

`MIT`
