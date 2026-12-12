// Entrypoint the grader launches (`node /bot/main.ts`).
//
// The vendored SDK in vendor/makefun-bot.ts speaks the replay protocol
// (hello, then batches of events/fills, answering with orders per slot)
// and keeps the account state current. All trading judgement lives in
// strategy.ts; this file only wires the default configuration into the
// SDK's run loop. Nothing here touches the clock, the network, or the
// filesystem, so a replay always produces the same orders.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
