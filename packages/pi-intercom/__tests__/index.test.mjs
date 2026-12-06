/**
 * pi-intercom - test barrel
 *
 * Entry point for the suite; imports every suite so `node --test` discovers all
 * tests from a single file.
 */

import './_protocol.test.mjs';
import './_policy.test.mjs';
import './_log.test.mjs';
import './_paths.test.mjs';
import './_registry.test.mjs';
import './_transport.test.mjs';
import './_delivery.test.mjs';
import './_replies.test.mjs';
import './_settings.test.mjs';
import './_service.test.mjs';
import './_commands.test.mjs';
import './_tools.test.mjs';
import './_render.test.mjs';
import './_extension.test.mjs';
