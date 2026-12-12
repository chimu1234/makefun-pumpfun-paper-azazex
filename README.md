# Whale Rider — Pump.fun Paper Sprint (TP 1.28 build)

[![make.fun](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/chimu1234/makefun-pumpfun-paper-azazex/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/chimu1234/makefun-pumpfun-paper-azazex/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

A deterministic paper-trading bot for the [Pump.fun Paper Sprint: Free Entry, Six Hours, Top 10 Paid](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) bounty on make.fun (free entry, $2 pool, top 10 paid). It trades 10 SOL of paper money on a 6-hour pump.fun bonding-curve replay, ranked by net PnL. Paper money only; no real funds traded.

## How it works

Measured on the kit's 24-hour dev window (1,222 coins), almost every simple rule loses: early momentum fades (the 2-slot latency buys the top of the spike), dip-buying mean-reverts down, and holding strong coins bleeds. The one structural edge is **explosive early buying**: a coin that takes ≥ 25 SOL of buys in its first 5 slots is already a third of the way to the ~85 SOL of real reserves migration needs, with momentum — and from the entry fill those coins run hard before they fade, while the price at completion is no better than the entry price. The money is in the spike, not in holding to migration.

The bot pyramids into that spike instead of taking one shot at it:

| Tier | Entry (within 5 slots of creation) | Size | Exit |
| --- | --- | --- | --- |
| **Whale** | cumulative buys ≥ 25 SOL, real SOL ≥ 10, ≥ 5 distinct non-creator buyers | first buy at the 1%-of-reserve cap (~0.25–0.30 SOL), then 0.2 SOL adds while the position is up ≥ 10%, price ≥ last buy, net flow ≥ 0 — up to 2 SOL/coin, 6 SOL deployed | +128% take-profit, −3% stop, trailing stop (arms +5%, exits on a −30% pullback from the peak), profit-floor lock (once +50%, never exit below +25%), or 2,000 slots |
| **Mid** | cumulative buys ≥ 12 SOL, real SOL ≥ 5, ≥ 2 distinct non-creator buyers | 0.03 SOL, one shot | +30% / −3%, same trailing stop and floor, or 20,000 slots |

The mid tier exists so the run clears the 20-coin guardrail even in a quiet 6-hour window; its own edge is small. Every round trip buys at least 0.01 SOL (the guardrail minimum). A coin whose creator sells before entry is skipped, and a position is never re-entered. At most 5 open positions (the harness cap).

This build adapts our own earlier Whale Rider entry for the same replay harness. Eleven parameter variants were graded on this kit before finalizing (`candidates.md` has the full log). The take-profit curve rises monotonically from +80% (+3.253 SOL) through +100% (+4.702) and +120% (+5.947) to +131% (+6.515), then falls off a cliff: +160% loses −2.016 SOL at 47.3% drawdown, because holding past the spike into migration dumps the position. This entry runs **+128%** — 0.074 SOL below the dev-window peak, in exchange for headroom from that cliff on the unseen final. Mid-tier upsizing (191 coins but +6.170 SOL), smaller stakes (+3.436) and a tighter −20% trail (+4.858) were tested and rejected.

## Backtest results (dev window, kit's local grader)

Official `grade-local` (process driver), dev window, TP +128%:

- **Net PnL +6.441 SOL** (return +64.4%), 90% interval −0.716 … +14.927 SOL
- 325 fills over **133 coins**, max drawdown 13.0% (guardrail limit 50%)
- Guardrails met: 133 coins traded (bar: round trips ≥ 0.01 SOL on ≥ 20 coins), drawdown OK
- At 2× fees net PnL is +5.778 SOL
- Top 3 coins made 84.6% of the gains; without them net PnL is −1.367 SOL — the score is concentrated and the interval crosses zero, so the edge is tail-driven, not a steady grind
- The two graded executions reproduced byte for byte (deterministic)

## Layout

- `main.ts` — entrypoint: the grader runs `node /bot/main.ts`
- `strategy.ts` — the strategy (this is the bot; everything else is the kit's SDK)
- `vendor/makefun-bot.ts` — the kit's `sdk/ts/makefun-bot.ts`, vendored byte for byte
- `tests/strategy.test.ts` — unit tests (`node --test tests/strategy.test.ts`): entries, exits, one-shot rule, determinism, pyramid adds, profit-floor lock
- `candidates.md` — the variant log behind the chosen parameters
- `.makefun/owner.json` — claim file naming the payout wallet

## Rules of the run

- Deterministic: no clock, no environment, no randomness — every decision is a pure function of the batches the harness sends, so the two graded executions produce byte-identical action logs.
- Writes nothing at runtime: the bot only answers on stdout, so it runs unchanged with the code directory mounted read-only.
- No network at grade time; everything the bot runs is in this repository.
- License: MIT.
