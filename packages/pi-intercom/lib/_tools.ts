/**
 * pi-intercom - tools
 *
 * Two tools, so the model can do this without the user typing a command:
 * `intercom_peers` to discover who is live, and `intercom_send` to hand a
 * message, a prompt or a slash command to one of them.
 *
 * `intercom_send` never pretends a delivery succeeded. A refused connection, a
 * missing peer or an ambiguous name comes back as the tool result, with the live
 * session list so the model can retry against a real name.
 */

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { failureText, inboxText, peersText, successText } from './_format.ts';
import type { IntercomService } from './_service.ts';
import type { IntercomKind } from './_types.ts';

type ToolDefinition = Parameters<ExtensionAPI['registerTool']>[0];

const KIND_SCHEMA = Type.Optional(
  Type.Union([Type.Literal('message'), Type.Literal('prompt'), Type.Literal('command')], {
    description:
      'message (default) delivers a peer request as a message; prompt sends it as a user prompt; command runs it as a slash command on an idle peer',
  })
);

const DELIVER_SCHEMA = Type.Optional(
  Type.Union([Type.Literal('steer'), Type.Literal('followUp')], {
    description:
      'How to queue the envelope when the peer is busy: followUp (default) waits for the run, steer interrupts after the current turn',
  })
);

/**
 * @param service the session service
 * @returns the `intercom_peers` tool definition
 */
export function createPeersTool(service: IntercomService): ToolDefinition {
  return {
    name: 'intercom_peers',
    label: 'Intercom Peers',
    description:
      'List the other live pi sessions that can receive an intercom message, with their name, working directory, model and session id.',
    promptSnippet: 'List live pi sessions reachable with intercom_send',
    promptGuidelines: [
      'Use intercom_peers before intercom_send when the user refers to another session by a name you have not seen yet.',
      'intercom_peers lists sessions that are running right now; a session that has quit is pruned and cannot receive messages.',
    ],
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, _ctx) {
      const peers = service.peers();

      return {
        content: [{ type: 'text', text: peersText(peers) }],
        details: {
          peers: peers.map((peer) => ({
            id: peer.record.id,
            name: peer.record.name,
            cwd: peer.record.cwd,
            model: peer.record.model,
            self: peer.self,
          })),
        },
      };
    },
  };
}

/**
 * @param service the session service
 * @returns the `intercom_inbox` tool definition
 */
export function createInboxTool(service: IntercomService): ToolDefinition {
  return {
    name: 'intercom_inbox',
    label: 'Intercom Inbox',
    description:
      'Show what this session still owes another pi session: questions waiting for an answer, commands held for an idle session, and requests this session sent that are still unanswered.',
    promptSnippet: 'Show pending intercom questions, held commands and unanswered requests',
    promptGuidelines: [
      'Use intercom_inbox when the user asks what other sessions are waiting on, or before answering a question the user is unsure arrived.',
      'intercom_inbox is read-only: it does not answer, cancel or resend anything.',
    ],
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, _ctx) {
      const inbox = service.inbox();

      return {
        content: [{ type: 'text', text: inboxText(inbox) }],
        details: inbox,
      };
    },
  };
}

interface SendParams {
  to: string;
  message: string;
  kind?: IntercomKind;
  waitForReply?: boolean;
  deliverAs?: 'steer' | 'followUp';
}

/**
 * @param service the session service
 * @returns the `intercom_send` tool definition
 */
export function createSendTool(service: IntercomService): ToolDefinition {
  return {
    name: 'intercom_send',
    label: 'Intercom Send',
    description:
      'Send a message, a prompt or a slash command to another live pi session. With waitForReply the peer answers with the text of its next assistant turn.',
    promptSnippet: 'Send a message, prompt or slash command to another live pi session',
    promptGuidelines: [
      'Use intercom_send when the user asks to talk to, hand work to, or ask a question of another pi session.',
      'Use intercom_send with waitForReply when the other session is expected to answer; the answer arrives later as a message in this session.',
      'Do not use intercom_send to talk to yourself or to a session that intercom_peers did not list.',
    ],
    parameters: Type.Object({
      to: Type.String({
        description:
          'Recipient session: its name, its session id, an id prefix, or a fragment of its working directory',
      }),
      message: Type.String({
        description: 'Text to send. For kind "command" this is the slash command, with or without "/"',
      }),
      kind: KIND_SCHEMA,
      waitForReply: Type.Optional(
        Type.Boolean({ description: 'Ask the peer to answer with its next assistant text once it settles' })
      ),
      deliverAs: DELIVER_SCHEMA,
    }),
    async execute(_toolCallId, params: SendParams, _signal, _onUpdate, _ctx) {
      const result = await service.send({
        to: params.to,
        text: params.message,
        ...(params.kind ? { kind: params.kind } : {}),
        ...(params.waitForReply ? { replyRequested: true } : {}),
        ...(params.deliverAs ? { deliverAs: params.deliverAs } : {}),
      });

      if (!result.ok) {
        const peers = service
          .peers()
          .filter((peer) => !peer.self)
          .map((peer) => peer.record);

        return {
          content: [{ type: 'text', text: failureText(result, peers) }],
          details: { ok: false, error: result.error, candidates: result.candidates ?? [] },
          isError: true,
        };
      }

      return {
        content: [
          {
            type: 'text',
            text:
              successText(result) +
              (params.waitForReply
                ? ' The peer will answer when its run settles; the answer arrives as a message.'
                : ''),
          },
        ],
        details: { ok: true, peer: result.peer, envelopeId: result.envelopeId },
      };
    },
  };
}
