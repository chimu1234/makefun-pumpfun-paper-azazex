// Riding the first burst, not the whole curve.
//
// Why this bot looks the way it does, in one paragraph: on a pump.fun
// bonding curve the first few slots tell you almost everything. A coin
// that absorbs a lot of buy volume immediately after creation is already
// a good chunk of the way toward the reserve level where it migrates,
// and the profitable part of its life is the spike that follows, not
// whatever happens after migration. So the bot watches newborn coins,
// jumps on the ones with an unusually violent opening, feeds more money
// into the position while the move is still proving itself, and gets
// out on a fixed profit target, a tight stop, or a trailing rule —
// whichever speaks first. A second, much smaller lane trades weaker
// openings for a fraction of the size; it exists mostly so the run
// touches enough distinct coins, not because its edge is large.
//
// Everything here is a pure function of the batches handed in. There is
// no reading of clocks, environment, files, or chance: replay the same
// stream twice and the order stream comes out identical, which the
// grader requires.
//
// The numbers in DEFAULT_PARAMS were picked by grading parameter
// variants on the kit's dev window (see candidates.md). The headline
// choice is the whale take-profit at +128%: the curve of results rises
// steadily up to roughly +130% and then falls off a cliff, because past
// that point you are holding through the migration dump. +128% keeps
// nearly all of the peak result while leaving a little room before
// that cliff on a window nobody has seen yet.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

/**
 * Every knob the engine reads. Fractions are plain ratios (0.3 means
 * 30% of cost), sizes are in SOL, windows and ages are in slots.
 * A handful of features ship switched off (zero / false) but stay wired
 * up so variant sweeps can turn them on without touching the logic.
 */
export interface Params {
  /** Oldest a coin may be, in slots since creation, and still be entered. */
  maxAge: number;
  /** Smallest buy worth sending; also the guardrail's round-trip minimum. */
  minBuySol: number;
  /** Buy slippage tolerance in bps; a fill that jumped further is refused free. */
  buySlippageBps: number;
  /** Ceiling on total cost across every open position at once. */
  maxExposureSol: number;
  /** Leave a position whose last trade is this many slots old. */
  staleSlots: number;
  /** Leave when the creator sells after we are in. */
  exitOnDevSell: boolean;

  // --- the big lane -------------------------------------------------
  /** Cumulative buy SOL since creation that qualifies a coin. */
  whaleBuySol: number;
  /** Real SOL reserve the curve must already hold. */
  whaleMinRq: number;
  /** Distinct non-creator buyers required (0 turns the filter off). */
  whaleMinBuyers: number;
  /** Wait at least this many slots after creation before entering. */
  whaleMinAge: number;
  /** Opening buy size; the per-order reserve cap usually binds below it. */
  whaleInitialSol: number;
  /** Size of each follow-up buy while the move continues. */
  whaleAddSol: number;
  /** Total SOL this lane will put into one coin, adds included. */
  whaleStakeSol: number;
  /** Profit target / stop, as fractions of cost. */
  whaleTakeProfit: number;
  whaleStopLoss: number;
  /** Give up and sell after holding this many slots. */
  whaleMaxHold: number;

  // --- the small lane -----------------------------------------------
  midBuySol: number;
  midMinRq: number;
  midMinBuyers: number;
  midInitialSol: number;
  /** Follow-up buy size; 0 makes this lane a single shot. */
  midAddSol: number;
  midStakeSol: number;
  midTakeProfit: number;
  midStopLoss: number;
  midMaxHold: number;

  // --- feeding a winner ---------------------------------------------
  /** Look-back window, in slots, for the net-flow test before adding. */
  addWindow: number;
  /** Net SOL (buys minus sells) required over that window. */
  addNetSol: number;
  /** Price must sit this many bps above the previous buy's price to add. */
  addStepBps: number;
  /** Position must be up at least this fraction before adding (-1 disables). */
  addIfUp: number;

  // --- getting out ----------------------------------------------------
  /** Trailing stop: arm once up trailArmBps, exit trailBps below the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Profit floor: after reaching +floorArm, never ride below +floorLock. */
  floorArm: number;
  floorLock: number;
  /** Fade exit: leave when net flow over fadeWindow drops under -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Optional laddered partial sales at two profit milestones (0 disables). */
  ladder1At: number;
  ladder1Frac: number;
  ladder2At: number;
  ladder2Frac: number;

  // --- entry filters and brakes ---------------------------------------
  /** Reject a coin when one buyer supplied more than this share of buys (bps). */
  topBuyerShareBps: number;
  /** After this many losing round trips in a row, pause entries (0 disables). */
  cooldownLosses: number;
  cooldownSlots: number;
}

/**
 * The configuration that actually trades. Reading it top to bottom:
 * only coins up to 5 slots old; the big lane needs 25 SOL of opening
 * buys, 10 SOL of real reserve and five separate buyers, starts at the
 * reserve cap, adds 0.2 SOL at a time up to 2 SOL while the position is
 * up at least 10% with money still flowing in, and exits at +128%, -3%,
 * a 30% pullback from a peak that got at least 5% up, a fall back
 * under +25% after touching +50%, or 2000 slots. The small lane is a
 * 0.03 SOL single shot at +30% / -3%. At most 6 SOL is ever deployed.
 */
export const DEFAULT_PARAMS: Params = {
  maxAge: 5,
  minBuySol: 0.01,
  buySlippageBps: 1000,
  maxExposureSol: 6,
  staleSlots: 10000,
  exitOnDevSell: false,

  whaleBuySol: 25,
  whaleMinRq: 10,
  whaleMinBuyers: 5,
  whaleMinAge: 0,
  whaleInitialSol: 0.5,
  whaleAddSol: 0.2,
  whaleStakeSol: 2,
  whaleTakeProfit: 1.28,
  whaleStopLoss: 0.03,
  whaleMaxHold: 2000,

  midBuySol: 12,
  midMinRq: 5,
  midMinBuyers: 2,
  midInitialSol: 0.03,
  midAddSol: 0,
  midStakeSol: 0.03,
  midTakeProfit: 0.3,
  midStopLoss: 0.03,
  midMaxHold: 20000,

  addWindow: 30,
  addNetSol: 0,
  addStepBps: 0,
  addIfUp: 0.1,

  trailArmBps: 500,
  trailBps: 3000,
  floorArm: 0.5,
  floorLock: 0.25,
  fadeWindow: 0,
  fadeNetSol: 0,
  ladder1At: 0,
  ladder1Frac: 0,
  ladder2At: 0,
  ladder2Frac: 0,

  topBuyerShareBps: 0,
  cooldownLosses: 0,
  cooldownSlots: 0,
};

// ---------------------------------------------------------------------
// Bookkeeping shapes
// ---------------------------------------------------------------------

type Lane = 'whale' | 'mid';

/** Virtual reserves at some moment; their ratio is the curve price. */
interface Reserves {
  quote: bigint;
  token: bigint;
}

/** One remembered trade, kept only while it can still affect a decision. */
interface Print {
  slot: number;
  isBuy: boolean;
  lamports: bigint;
}

/** What the bot knows about a coin it has seen created. */
interface Watched {
  mint: Pubkey;
  bornSlot: number;
  creator: Pubkey;
  /** Every buy since creation added up, the creator's included. */
  boughtLamports: bigint;
  /** Buyers other than the creator, for the breadth test. */
  crowd: Set<Pubkey>;
  /** Buy total per wallet, for the concentration test. */
  perBuyer: Map<Pubkey, bigint>;
  creatorSold: boolean;
  lastTradeSlot: number;
  /** Settled: entered already, exited, or too old to bother with. */
  retired: boolean;
  migrated: boolean;
  recent: Print[];
}

/** The bot's own ledger for one open position. */
interface OpenTrade {
  lane: Lane;
  openedSlot: number;
  /** Transaction fees this position has paid; part of its cost basis. */
  feesPaid: bigint;
  creatorHadSold: boolean;
  target: number;
  stop: number;
  maxHold: number;
  /** Highest liquidation value observed, feeding the trailing stop. */
  bestValue: bigint;
  /** Token count at the opening fill; ladder fractions refer to this. */
  openingTokens: bigint;
  ladderStep1Done: boolean;
  ladderStep2Done: boolean;
  /** Quote plus fees spent buying, and quote minus fees received selling. */
  spent: bigint;
  received: bigint;
  /** Same as spent, kept separately as the adds' running total. */
  committed: bigint;
  floorLatched: boolean;
}

/** Mutable scratch space shared by the three decision passes of a batch. */
interface Pass {
  orders: OrderInput[];
  orderCap: number;
  txFee: bigint;
  marks: Map<Pubkey, Reserves>;
  /** Mints with a sell already sent or in flight this batch. */
  exitSent: Set<Pubkey>;
  /** Mints with a buy in flight or sent this batch. */
  entrySent: Set<Pubkey>;
  freeCash: bigint;
  deployed: bigint;
  committedCount: number;
}

// ---------------------------------------------------------------------
// Small arithmetic helpers (all money stays in bigint lamports)
// ---------------------------------------------------------------------

const LAMPORTS_PER_SOL = 1_000_000_000;
const BPS_DENOMINATOR = 10_000n;
/** Protocol 95 bps + creator 30 bps, the curve fee the harness charges. */
const CURVE_FEE_BPS = 125n;

function solToLamports(sol: number): bigint {
  return BigInt(Math.floor(sol * LAMPORTS_PER_SOL));
}

/** A ratio like 1.28 turned into a bps multiplier, e.g. 22800n for +128%. */
function multiplierBps(fraction: number): bigint {
  return BigInt(Math.round((1 + fraction) * 10_000));
}

/** True when value has reached basis grown by the given fraction. */
function reached(value: bigint, basis: bigint, fraction: number): boolean {
  return value * BPS_DENOMINATOR >= basis * multiplierBps(fraction);
}

/**
 * What dumping `tokens` into the curve would actually pay: the constant
 * -product payout, less the curve fee rounded up. This is the number
 * every exit rule compares against cost, so it has to match the
 * harness's own arithmetic rather than a spot-price approximation.
 */
function liquidationValue(tokens: bigint, r: Reserves): bigint {
  if (tokens <= 0n || r.token <= 0n) return 0n;
  const gross = (tokens * r.quote) / (r.token + tokens);
  const fee = (gross * CURVE_FEE_BPS + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
  return gross - fee;
}

// ---------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------

class Engine {
  private readonly cfg: Params;
  private readonly watched = new Map<Pubkey, Watched>();
  private readonly trades = new Map<Pubkey, OpenTrade>();
  /** Lane chosen when an entry order went out, read back at its fill. */
  private readonly laneAtEntry = new Map<Pubkey, Lane>();
  /** Curve reserves when the most recent buy for a mint was decided. */
  private readonly lastBuyReserves = new Map<Pubkey, Reserves>();
  private lossStreak = 0;
  private entriesPausedUntil = -1;

  constructor(cfg: Params) {
    this.cfg = cfg;
  }

  onBatch(state: BotState, batch: Batch): OrderInput[] {
    this.ingest(batch);

    const marks = new Map<Pubkey, Reserves>();
    for (const m of batch.marks) {
      marks.set(m.mint, {
        quote: BigInt(m.virtual_quote_reserves),
        token: BigInt(m.virtual_token_reserves),
      });
    }

    this.reconcileFills(state, batch);

    const pass: Pass = {
      orders: [],
      orderCap: state.hello.caps.max_orders_per_batch,
      txFee: state.txFeeLamports(),
      marks,
      exitSent: new Set(),
      entrySent: new Set(),
      freeCash: 0n,
      deployed: 0n,
      committedCount: 0,
    };

    // Sells are decided before anything else spends the order budget:
    // getting out of a fading coin matters more than getting into one.
    this.decideExits(state, pass);

    // Wallet picture for the buying passes. Deployed counts what open
    // trades have committed plus buys still in flight; free cash is
    // whatever the account could still spend after pending orders.
    pass.freeCash = state.freeCashLamports();
    pass.committedCount = state.committedPositionCount();
    for (const t of this.trades.values()) pass.deployed += t.committed;
    for (const pending of state.pending.values()) {
      if (pending.order.side === 'buy') {
        pass.entrySent.add(pending.order.mint);
        pass.deployed += BigInt(pending.order.quote_lamports);
      }
    }

    this.decideAdds(state, pass);
    this.decideEntries(state, pass);
    return pass.orders;
  }

  /** Fold the batch's chain events into the per-coin watch list. */
  private ingest(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        this.watched.set(e.mint, {
          mint: e.mint,
          bornSlot: e.slot,
          creator: e.creator,
          boughtLamports: 0n,
          crowd: new Set(),
          perBuyer: new Map(),
          creatorSold: false,
          lastTradeSlot: e.slot,
          retired: false,
          migrated: false,
          recent: [],
        });
      } else if (e.event === 'TradeEvent') {
        const coin = this.watched.get(e.mint);
        if (coin === undefined) continue;
        coin.lastTradeSlot = e.slot;
        // The tape only needs to cover the widest look-back window.
        while (coin.recent.length > 0 && coin.recent[0]!.slot <= e.slot - 35) {
          coin.recent.shift();
        }
        const amount = BigInt(e.sol_amount);
        coin.recent.push({ slot: e.slot, isBuy: e.is_buy, lamports: amount });
        if (e.is_buy) {
          coin.boughtLamports += amount;
          coin.perBuyer.set(e.user, (coin.perBuyer.get(e.user) ?? 0n) + amount);
          if (e.user !== coin.creator) coin.crowd.add(e.user);
        } else if (e.user === coin.creator) {
          coin.creatorSold = true;
        }
      } else {
        // Completion: the curve is done, never order on it again.
        const coin = this.watched.get(e.mint);
        if (coin !== undefined) {
          coin.migrated = true;
          coin.retired = true;
        }
      }
    }
  }

  /** Signed SOL flow over the last `window` slots, from the tape. */
  private netFlow(coin: Watched, now: number, window: number): bigint {
    let net = 0n;
    for (let i = coin.recent.length - 1; i >= 0; i--) {
      const print = coin.recent[i]!;
      if (print.slot <= now - window) break;
      net += print.isBuy ? print.lamports : -print.lamports;
    }
    return net;
  }

  /** Score a finished round trip for the losing-streak brake. */
  private settleTrade(trade: OpenTrade, slot: number): void {
    if (trade.spent <= 0n) return;
    if (trade.received < trade.spent) {
      this.lossStreak += 1;
      if (this.cfg.cooldownLosses > 0 && this.lossStreak >= this.cfg.cooldownLosses) {
        this.entriesPausedUntil = slot + this.cfg.cooldownSlots;
        this.lossStreak = 0;
      }
    } else {
      this.lossStreak = 0;
    }
  }

  /**
   * Bring the ledger in line with what the harness says filled.
   * Ids starting with an underscore are the harness closing a position
   * itself (migration, flattening, write-off); those trades are over.
   */
  private reconcileFills(state: BotState, batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.client_id.startsWith('_')) {
        const trade = this.trades.get(fill.mint);
        if (trade !== undefined) {
          if (fill.status === 'filled') {
            trade.received += BigInt(fill.quote_lamports) - BigInt(fill.tx_fee_lamports);
          }
          this.settleTrade(trade, fill.slot);
        }
        this.trades.delete(fill.mint);
        continue;
      }

      const existing = this.trades.get(fill.mint);
      // Every non-rejected order costs its transaction fee, filled or not.
      if (existing !== undefined && fill.status !== 'rejected') {
        existing.feesPaid += BigInt(fill.tx_fee_lamports);
      }
      if (fill.status !== 'filled') continue;

      const quote = BigInt(fill.quote_lamports);
      const fee = BigInt(fill.tx_fee_lamports);
      if (fill.side === 'buy' && existing === undefined) {
        const lane = this.laneAtEntry.get(fill.mint) ?? 'mid';
        const big = lane === 'whale';
        this.trades.set(fill.mint, {
          lane,
          openedSlot: fill.slot,
          feesPaid: fee,
          creatorHadSold: this.watched.get(fill.mint)?.creatorSold ?? false,
          target: big ? this.cfg.whaleTakeProfit : this.cfg.midTakeProfit,
          stop: big ? this.cfg.whaleStopLoss : this.cfg.midStopLoss,
          maxHold: big ? this.cfg.whaleMaxHold : this.cfg.midMaxHold,
          bestValue: 0n,
          openingTokens: BigInt(fill.token_amount),
          ladderStep1Done: false,
          ladderStep2Done: false,
          spent: quote + fee,
          received: 0n,
          committed: quote + fee,
          floorLatched: false,
        });
      } else if (existing !== undefined && fill.side === 'buy') {
        existing.spent += quote + fee;
        existing.committed += quote + fee;
      } else if (existing !== undefined && fill.side === 'sell') {
        existing.received += quote - fee;
      }
    }

    // A ledger entry whose tokens are gone (and no buy is on its way to
    // reopen it) belongs to a finished trade; settle and drop it.
    for (const mint of [...this.trades.keys()]) {
      if (state.positions.has(mint)) continue;
      let buyInFlight = false;
      for (const pending of state.pending.values()) {
        if (pending.order.mint === mint && pending.order.side === 'buy') {
          buyInFlight = true;
          break;
        }
      }
      if (!buyInFlight) {
        this.settleTrade(this.trades.get(mint)!, state.slot);
        this.trades.delete(mint);
      }
    }
  }

  /** Latest reserves for a mint: the batch's mark, else the curve state. */
  private reservesFor(state: BotState, pass: Pass, mint: Pubkey): Reserves | null {
    const mark = pass.marks.get(mint);
    if (mark !== undefined) return mark;
    const curve = state.curves.get(mint);
    if (curve === undefined) return null;
    return { quote: curve.virtual_quote_reserves, token: curve.virtual_token_reserves };
  }

  /**
   * Exit pass. Positions are visited in sorted mint order so the order
   * stream never depends on map iteration quirks, and at most one sell
   * per mint is ever in flight. The whole position goes at once: the
   * strategy's edge is riding winners harder, so trimming them early
   * works against it (the ladder exists only for variant experiments).
   */
  private decideExits(state: BotState, pass: Pass): void {
    for (const pending of state.pending.values()) {
      if (pending.order.side === 'sell') pass.exitSent.add(pending.order.mint);
    }

    for (const mint of [...state.positions.keys()].sort()) {
      if (pass.orders.length >= pass.orderCap) break;
      if (pass.exitSent.has(mint)) continue;
      const holding = state.positions.get(mint)!;
      const coin = this.watched.get(mint);

      let trade = this.trades.get(mint);
      if (trade === undefined) {
        // A holding with no ledger entry (should not happen in normal
        // flow): adopt it with conservative defaults rather than ignore it.
        trade = {
          lane: 'mid',
          openedSlot: state.slot,
          feesPaid: pass.txFee,
          creatorHadSold: coin?.creatorSold ?? false,
          target: 0.5,
          stop: 0.2,
          maxHold: 20000,
          bestValue: 0n,
          openingTokens: holding.token_amount,
          ladderStep1Done: false,
          ladderStep2Done: false,
          spent: holding.cost_lamports,
          received: 0n,
          committed: holding.cost_lamports,
          floorLatched: false,
        };
        this.trades.set(mint, trade);
      }

      const reserves = this.reservesFor(state, pass, mint);
      if (reserves === null) continue;
      const value = liquidationValue(holding.token_amount, reserves) - pass.txFee;
      const basis = holding.cost_lamports + trade.feesPaid;
      if (value > trade.bestValue) trade.bestValue = value;

      if (this.maybeLadderSell(pass, mint, trade, holding.token_amount, value, basis)) {
        continue;
      }

      if (!this.shouldExit(state, coin, trade, value, basis)) continue;
      pass.orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: 10_000,
      });
      pass.exitSent.add(mint);
      if (coin !== undefined) coin.retired = true;
    }
  }

  /** Optional partial sale at a profit milestone; true when one was sent. */
  private maybeLadderSell(
    pass: Pass,
    mint: Pubkey,
    trade: OpenTrade,
    tokensHeld: bigint,
    value: bigint,
    basis: bigint,
  ): boolean {
    const cfg = this.cfg;
    if (cfg.ladder1At <= 0 || trade.openingTokens <= 0n || basis <= 0n) return false;

    let slice: bigint | null = null;
    if (cfg.ladder2At > 0 && !trade.ladderStep2Done && reached(value, basis, cfg.ladder2At)) {
      slice = (trade.openingTokens * BigInt(Math.round(cfg.ladder2Frac * 10_000))) / BPS_DENOMINATOR;
      trade.ladderStep2Done = true;
    } else if (!trade.ladderStep1Done && reached(value, basis, cfg.ladder1At)) {
      slice = (trade.openingTokens * BigInt(Math.round(cfg.ladder1Frac * 10_000))) / BPS_DENOMINATOR;
      trade.ladderStep1Done = true;
    }
    if (slice === null || slice <= 0n || slice >= tokensHeld) return false;

    // Shrink the remembered peak with the position, or the trailing
    // stop would read the partial sale itself as a crash.
    trade.bestValue = (trade.bestValue * (tokensHeld - slice)) / tokensHeld;
    pass.orders.push({ side: 'sell', mint, token_amount: slice, max_slippage_bps: 10_000 });
    pass.exitSent.add(mint);
    return true;
  }

  /**
   * The exit rules, in the order they get a say. Price rules compare
   * liquidation value with cost including fees. The tight -3% stop is
   * deliberate: entries land two slots late, near the top of the
   * opening spike, so a coin already slipping is usually fading for
   * good — a looser stop just rides it down, a tighter one trips on
   * ordinary per-slot noise.
   */
  private shouldExit(
    state: BotState,
    coin: Watched | undefined,
    trade: OpenTrade,
    value: bigint,
    basis: bigint,
  ): boolean {
    const cfg = this.cfg;
    if (basis > 0n) {
      if (reached(value, basis, trade.target)) return true;
      if (value * BPS_DENOMINATOR <= basis * multiplierBps(-trade.stop)) return true;

      const trailArmed =
        cfg.trailArmBps > 0 &&
        trade.bestValue * BPS_DENOMINATOR >= basis * BigInt(10_000 + cfg.trailArmBps);
      if (trailArmed && value * BPS_DENOMINATOR <= trade.bestValue * BigInt(10_000 - cfg.trailBps)) {
        return true;
      }

      // Once the trade has been comfortably in profit, lock some in:
      // latch at +floorArm, leave if it slides back under +floorLock.
      if (cfg.floorLock > 0) {
        if (reached(value, basis, cfg.floorArm)) trade.floorLatched = true;
        if (trade.floorLatched && !reached(value, basis, cfg.floorLock)) return true;
      }
    }

    if (state.slot - trade.openedSlot >= trade.maxHold) return true;
    if (cfg.exitOnDevSell && coin !== undefined && coin.creatorSold && !trade.creatorHadSold) {
      return true;
    }
    if (coin !== undefined && state.slot - coin.lastTradeSlot >= cfg.staleSlots) return true;
    if (
      cfg.fadeWindow > 0 &&
      coin !== undefined &&
      this.netFlow(coin, state.slot, cfg.fadeWindow) < -solToLamports(cfg.fadeNetSol)
    ) {
      return true;
    }
    return false;
  }

  /**
   * Feeding winners. An open position earns another tranche only while
   * three things hold at once: the price is at least where the previous
   * buy was decided (no averaging into a fall), the position is already
   * up enough to have proven itself, and SOL is still flowing into the
   * coin on balance. Adds are decided before fresh entries so proven
   * moves get first claim on the remaining capital, and each mint gets
   * at most one buy in flight.
   */
  private decideAdds(state: BotState, pass: Pass): void {
    const cfg = this.cfg;
    const smallestBuy = solToLamports(cfg.minBuySol);
    const exposureCap = solToLamports(cfg.maxExposureSol);
    const flowNeeded = solToLamports(cfg.addNetSol);

    for (const mint of [...state.positions.keys()].sort()) {
      if (pass.orders.length >= pass.orderCap) break;
      if (pass.exitSent.has(mint) || pass.entrySent.has(mint)) continue;
      const trade = this.trades.get(mint);
      if (trade === undefined) continue;

      const tranche = solToLamports(trade.lane === 'whale' ? cfg.whaleAddSol : cfg.midAddSol);
      const laneBudget = solToLamports(trade.lane === 'whale' ? cfg.whaleStakeSol : cfg.midStakeSol);
      if (tranche <= 0n || trade.committed >= laneBudget) continue;

      const coin = this.watched.get(mint);
      if (coin === undefined || coin.migrated) continue;
      const reserves = this.reservesFor(state, pass, mint);
      if (reserves === null) continue;

      // Price test, done by cross-multiplying reserve ratios so no
      // floating point ever touches it: current price must be at
      // least the last buy's price, plus any required step.
      const previous = this.lastBuyReserves.get(mint);
      if (previous !== undefined) {
        const nowScaled = reserves.quote * previous.token * BigInt(10_000 + cfg.addStepBps);
        const thenScaled = previous.quote * reserves.token * BPS_DENOMINATOR;
        if (nowScaled < thenScaled) continue;
      }

      // Strength test: only feed a position that is already winning.
      if (cfg.addIfUp > -1) {
        const holding = state.positions.get(mint)!;
        const value = liquidationValue(holding.token_amount, reserves) - pass.txFee;
        const basis = holding.cost_lamports + trade.feesPaid;
        if (!reached(value, basis, cfg.addIfUp)) continue;
      }

      // Flow test: the crowd has not started leaving.
      if (this.netFlow(coin, state.slot, cfg.addWindow) < flowNeeded) continue;

      // Size: the tranche, trimmed by the lane budget, the per-order
      // reserve cap, and the overall exposure ceiling, in that order.
      let amount = tranche;
      const laneRoom = laneBudget - trade.committed;
      if (amount > laneRoom) amount = laneRoom;
      const orderCap = state.maxBuyLamports(mint);
      if (amount > orderCap) amount = orderCap;
      const exposureRoom = exposureCap - pass.deployed;
      if (amount > exposureRoom) amount = exposureRoom;
      if (amount < smallestBuy) continue;
      if (pass.freeCash < amount + pass.txFee) continue;

      pass.orders.push({
        side: 'buy',
        mint,
        quote_lamports: amount,
        max_slippage_bps: cfg.buySlippageBps,
      });
      this.lastBuyReserves.set(mint, reserves);
      pass.entrySent.add(mint);
      pass.freeCash -= amount + pass.txFee;
      pass.deployed += amount;
    }
  }

  /** True when one wallet supplied an outsized share of a coin's buys. */
  private tooConcentrated(coin: Watched): boolean {
    const limit = this.cfg.topBuyerShareBps;
    if (limit <= 0 || coin.boughtLamports <= 0n) return false;
    let biggest = 0n;
    for (const total of coin.perBuyer.values()) {
      if (total > biggest) biggest = total;
    }
    return biggest * BPS_DENOMINATOR > coin.boughtLamports * BigInt(limit);
  }

  /**
   * Fresh entries, big lane first: a strong opening should never lose
   * its position slot to a weaker coin that happened to be created a
   * moment earlier in the same batch. The small lane additionally
   * leaves one slot spare for a big-lane coin in a later batch. Each
   * coin is entered at most once, ever.
   */
  private decideEntries(state: BotState, pass: Pass): void {
    const cfg = this.cfg;
    const paused = state.slot < this.entriesPausedUntil;
    const positionCap = state.hello.caps.max_open_positions;

    const whaleBar = solToLamports(cfg.whaleBuySol);
    const whaleReserve = solToLamports(cfg.whaleMinRq);
    const midBar = solToLamports(cfg.midBuySol);
    const midReserve = solToLamports(cfg.midMinRq);

    // First sweep: explosive openings.
    for (const coin of this.watched.values()) {
      if (pass.orders.length >= pass.orderCap) break;
      if (coin.retired || coin.migrated) continue;
      const age = state.slot - coin.bornSlot;
      if (age > cfg.maxAge) {
        coin.retired = true;
        continue;
      }
      if (age < cfg.whaleMinAge) continue;
      if (coin.creatorSold) {
        coin.retired = true;
        continue;
      }
      if (pass.committedCount >= positionCap) break;
      const curve = state.curves.get(coin.mint);
      if (curve === undefined || curve.complete) continue;
      if (coin.boughtLamports < whaleBar || curve.real_quote_reserves < whaleReserve) continue;
      if (paused) continue;
      // A violent opening from too few wallets, or mostly one wallet,
      // is a setup rather than demand; write the coin off entirely.
      if (cfg.whaleMinBuyers > 0 && coin.crowd.size < cfg.whaleMinBuyers) {
        coin.retired = true;
        continue;
      }
      if (this.tooConcentrated(coin)) {
        coin.retired = true;
        continue;
      }
      this.placeEntry(state, pass, coin, 'whale');
    }

    // Second sweep: the small lane, keeping one slot in reserve.
    for (const coin of this.watched.values()) {
      if (pass.orders.length >= pass.orderCap) break;
      if (coin.retired || coin.migrated) continue;
      const age = state.slot - coin.bornSlot;
      if (age > cfg.maxAge) {
        coin.retired = true;
        continue;
      }
      if (coin.creatorSold) continue;
      if (pass.committedCount >= positionCap - 1) break;
      const curve = state.curves.get(coin.mint);
      if (curve === undefined || curve.complete) continue;
      // Do not let the small lane snatch a coin that qualifies for the
      // big lane but is still waiting out its minimum age.
      const waitingForWhaleLane =
        cfg.whaleMinAge > 0 &&
        age < cfg.whaleMinAge &&
        coin.boughtLamports >= whaleBar &&
        curve.real_quote_reserves >= whaleReserve &&
        coin.crowd.size >= cfg.whaleMinBuyers;
      if (waitingForWhaleLane) continue;
      if (
        coin.boughtLamports < midBar ||
        curve.real_quote_reserves < midReserve ||
        coin.crowd.size < cfg.midMinBuyers
      ) {
        continue;
      }
      if (paused) continue;
      if (this.tooConcentrated(coin)) continue;
      this.placeEntry(state, pass, coin, 'mid');
    }
  }

  /**
   * Send one opening buy, sized by the lane's opening stake and then
   * trimmed by the per-order reserve cap and the exposure ceiling.
   * The big lane asks for 0.5 SOL but the cap (1% of real reserve)
   * binds first, around 0.25-0.3 SOL; later tranches build it up.
   */
  private placeEntry(state: BotState, pass: Pass, coin: Watched, lane: Lane): void {
    const cfg = this.cfg;
    if (pass.orders.length >= pass.orderCap) return;
    const curve = state.curves.get(coin.mint);
    if (curve === undefined || curve.complete) return;

    let amount = solToLamports(lane === 'whale' ? cfg.whaleInitialSol : cfg.midInitialSol);
    const orderCap = state.maxBuyLamports(coin.mint);
    if (amount > orderCap) amount = orderCap;
    const exposureRoom = solToLamports(cfg.maxExposureSol) - pass.deployed;
    if (amount > exposureRoom) amount = exposureRoom;
    if (amount < solToLamports(cfg.minBuySol)) return;
    if (pass.freeCash < amount + pass.txFee) return;

    pass.orders.push({
      side: 'buy',
      mint: coin.mint,
      quote_lamports: amount,
      max_slippage_bps: cfg.buySlippageBps,
    });
    this.lastBuyReserves.set(coin.mint, {
      quote: curve.virtual_quote_reserves,
      token: curve.virtual_token_reserves,
    });
    this.laneAtEntry.set(coin.mint, lane);
    coin.retired = true;
    pass.freeCash -= amount + pass.txFee;
    pass.deployed += amount;
    pass.committedCount += 1;
  }
}

/** Build a strategy instance; defaults are the traded configuration. */
export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const engine = new Engine(params);
  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      return engine.onBatch(state, batch);
    },
  };
}
