/**
 * pi-intercom - delivery
 *
 * The decision of how an accepted envelope reaches the local session, kept
 * separate from the calls that make it, so the matrix is testable without a
 * running agent.
 *
 * Two rules shape it. While the session is streaming, a message is queued as a
 * follow-up, and becomes a steer only when the peer asked for one.
 * And a slash command is only dispatched on an idle session, because pi forgets
 * the `expandPromptTemplates` flag as soon as the text is queued; a command that
 * arrives mid-run is therefore held until the run settles.
 */

import { MESSAGE_CUSTOM_TYPE } from './_constants.ts';
import { commandText, formatForModel } from './_protocol.ts';
import type { DeliveryDecision, DeliveryPlan, IntercomEnvelope, MessageDetails } from './_types.ts';

/** The slice of pi the delivery path uses, so a test can pass a recorder. */
export interface DeliveryTarget {
  sendMessage: (
    message: { customType: string; content: string; display: boolean; details: MessageDetails },
    options?: {
      triggerTurn?: boolean;
      deliverAs?: 'steer' | 'followUp' | 'nextTurn';
    }
  ) => void;
  sendUserMessage: (
    content: string,
    options?: { deliverAs?: 'steer' | 'followUp'; expandPromptTemplates?: boolean }
  ) => void;
}

/** Everything the decision depends on. */
export interface DeliveryInput {
  envelope: IntercomEnvelope;
  /** Whether the receiving session is idle right now. */
  idle: boolean;
  /** Whether the receiver accepts inbound envelopes at all. */
  accept: boolean;
  /** Session id of the receiver, so a loop back to itself is refused. */
  selfId: string;
}

/**
 * Decide what to do with an inbound envelope.
 *
 * @param input envelope, receiver state and identity
 * @returns ignore, queue, or the plan to deliver
 */
export function planDelivery(input: DeliveryInput): DeliveryDecision {
  const { envelope, idle, accept, selfId } = input;

  if (!accept) {
    return { action: 'ignore', reason: 'this session does not accept intercom messages' };
  }

  if (envelope.from.id === selfId) {
    return { action: 'ignore', reason: 'a session cannot message itself' };
  }

  const deliverAs = idle ? undefined : envelope.steer ? 'steer' : 'followUp';
  const trackReply = envelope.kind !== 'reply' && envelope.replyRequested === true;

  switch (envelope.kind) {
    case 'command': {
      if (!idle) {
        return { action: 'queue', reason: 'commands run when the session is idle' };
      }

      const plan: DeliveryPlan = { channel: 'command', expandPromptTemplates: true };

      return { action: 'deliver', plan, trackReply };
    }
    case 'prompt': {
      const plan: DeliveryPlan = { channel: 'prompt', ...(deliverAs ? { deliverAs } : {}) };

      return { action: 'deliver', plan, trackReply };
    }
    case 'reply': {
      const plan: DeliveryPlan = { channel: 'message', triggerTurn: true, ...(deliverAs ? { deliverAs } : {}) };

      return { action: 'deliver', plan, trackReply: false };
    }
    default: {
      const plan: DeliveryPlan = { channel: 'message', triggerTurn: true, ...(deliverAs ? { deliverAs } : {}) };

      return { action: 'deliver', plan, trackReply };
    }
  }
}

/**
 * Build the renderer/details payload for an inbound envelope. The text itself
 * lives in `content`, which is what the model sees; details are transcript-only
 * and stay small.
 *
 * @param envelope inbound envelope
 * @returns details for the custom message
 */
export function messageDetails(envelope: IntercomEnvelope): MessageDetails {
  return {
    id: envelope.id,
    kind: envelope.kind,
    from: envelope.from,
    createdAt: envelope.createdAt,
    ...(envelope.replyTo ? { replyTo: envelope.replyTo } : {}),
    ...(envelope.status ? { status: envelope.status } : {}),
  };
}

/**
 * Make the pi calls a plan describes.
 *
 * @param target pi, or a recorder with the same surface
 * @param envelope the accepted envelope
 * @param plan the decision
 */
export function executeDelivery(target: DeliveryTarget, envelope: IntercomEnvelope, plan: DeliveryPlan): void {
  if (plan.channel === 'message') {
    target.sendMessage(
      {
        customType: MESSAGE_CUSTOM_TYPE,
        content: formatForModel(envelope),
        display: true,
        details: messageDetails(envelope),
      },
      {
        ...(plan.triggerTurn === undefined ? {} : { triggerTurn: plan.triggerTurn }),
        ...(plan.deliverAs ? { deliverAs: plan.deliverAs } : {}),
      }
    );

    return;
  }

  const text = plan.channel === 'command' ? commandText(envelope.text) : envelope.text;

  target.sendUserMessage(text, {
    ...(plan.deliverAs ? { deliverAs: plan.deliverAs } : {}),
    ...(plan.expandPromptTemplates ? { expandPromptTemplates: true } : {}),
  });
}
