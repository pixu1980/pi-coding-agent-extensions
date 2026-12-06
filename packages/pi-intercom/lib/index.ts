/**
 * pi-intercom - extension factory
 *
 * Wires the session service to pi's lifecycle:
 *
 *   session_start        register the session and bind its socket
 *   session_info_changed re-advertise the name after `/name`
 *   model_select         re-advertise the model after `/model`
 *   agent_start          publish that the session is busy
 *   agent_settled        publish idle, run held commands, answer questions
 *   session_shutdown     release the socket and the registry record
 *
 * The four renderers are registered once, at load, so a message from a peer
 * that arrives during the first turn is already drawn with its provenance
 * header, an outbound envelope leaves a card in the transcript, and the inbox
 * card can be asked for at any time.
 */

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import {
  COMMAND_ENTRY_TYPE,
  INBOX_ENTRY_TYPE,
  MESSAGE_CUSTOM_TYPE,
  PEERS_ENTRY_TYPE,
  SENT_ENTRY_TYPE,
} from './_constants.ts';
import { registerIntercomCommand } from './_commands.ts';
import { createLogger } from './_log.ts';
import {
  createCommandEntryRenderer,
  createInboxEntryRenderer,
  createIntercomMessageRenderer,
  createPeersEntryRenderer,
  createSentEntryRenderer,
} from './_render.ts';
import { IntercomService } from './_service.ts';
import { createInboxTool, createPeersTool, createSendTool } from './_tools.ts';

export default function (pi: ExtensionAPI): void {
  const service = new IntercomService({ pi, log: createLogger(process.env) });

  pi.registerTool(createPeersTool(service));
  pi.registerTool(createSendTool(service));
  pi.registerTool(createInboxTool(service));
  registerIntercomCommand(pi, service);

  pi.registerMessageRenderer(MESSAGE_CUSTOM_TYPE, createIntercomMessageRenderer());
  pi.registerEntryRenderer(PEERS_ENTRY_TYPE, createPeersEntryRenderer());
  pi.registerEntryRenderer(SENT_ENTRY_TYPE, createSentEntryRenderer());
  pi.registerEntryRenderer(INBOX_ENTRY_TYPE, createInboxEntryRenderer());
  pi.registerEntryRenderer(COMMAND_ENTRY_TYPE, createCommandEntryRenderer());

  pi.on('session_start', async (_event, ctx) => {
    await service.start(ctx);
  });

  pi.on('session_info_changed', (_event, ctx) => {
    service.refreshName(ctx);
  });

  pi.on('model_select', (event) => {
    service.refreshModel(event.model?.id);
  });

  pi.on('agent_start', () => {
    service.setBusy(true);
  });

  pi.on('agent_settled', async (event, ctx) => {
    await service.onSettled(ctx, event.aborted);
  });

  pi.on('session_shutdown', async () => {
    await service.stop();
  });
}
