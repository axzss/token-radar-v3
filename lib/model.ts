// Token Radar v3 — the value model, fitted at runtime from the snapshot itself.
//
// Every fitted number is computed from the snapshot in this file, never written
// here as a fact: the program fits a line through the protocols whose token
// already trades, measures how badly that line predicts the ones it did not
// see, and only then prices the protocols that still record no token. The
// dashboard prints the fit and both held-out tests, good or bad.
//
// The model, in one paragraph:
//
//   1. FIT. On the protocols with a positive market cap, regress log(market
//      cap) on log(TVL): one slope, one intercept. That is the fitted core.
//   2. TILT. Each category gets its own multiple: the median of its peers'
//      log(market-cap-per-TVL), shrunk toward the global median with a
//      pseudo-count of 8 and clamped to [0.5, 2]. The log scale matters —
//      one peer with a 400x ratio must not drag its whole category to the
//      clamp, and a category with a single peer still gets a tilt instead
//      of the silent 1.0 a peer-count cutoff would give it.
//   3. GROWTH and MATURITY. The fitted value is nudged by the 7-day TVL
//      change (clamped to [-50, +100]%, weight 0.6, so a protocol growing
//      11% reads about 7% richer than a flat one) and by tenure (0.7 for a
//      newborn, 1.2 after four years: older reads a little more established).
//   4. ODDS. A protocol's launch odds are its peer group's token rate
//      times its age band's survival factor — the share of the band still
//      recording no token, over the youngest band's share. The direction is
//      the point: on this snapshot 67% of protocols under a year old still
//      record no token, but only 21% of the ones over three years old do,
//      so a protocol that has run three years with no token is a slow
//      launcher and its odds fall to about a third of a young peer's. The
//      odds are capped at 0.60, because a peer rate counts tokens that
//      already trade, not launches still to come.
//   5. VALUE. Implied launch value = fitted value x launch odds. Protocols
//      the watchlist rule excludes (exchanges, versioned pools, wrapped /
//      staked / bridged products) keep a token-shaped value at 2% of their
//      fitted value, capped below the cheapest genuine candidate, so they
//      stay on the board without ever outranking one. Protocols whose token
//      already trades carry $1 of launch value — the launch already
//      happened — and their market cap is shown beside them as the market's
//      own number, not the model's.
//
// Held-out honesty, measured on this snapshot: the random 80/20 split by
// slug hash scores R2 0.36 with a median error of 71%, and the walk-forward
// split (fit before 2025, test 2025+) scores below zero — the model ranks,
// it does not forecast prices, and the page says that in plain words.
// Against the same splits, the previous version's predictor scored R2 0.35
// (random) and -0.27 (walk-forward) with median errors of 66% and 91%:
// the v3 tilt is a small real gain on the random split and the full fit
// (R2 0.26 vs 0.22), not a revolution, and the dashboard does not claim
// otherwise.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

export const MODEL_VERSION = 'radar-3';

// Structural choices only — every fitted number is computed, never written here.
const GROWTH_WEIGHT = 0.6; // growth term: 1 + 0.6 * clamped growth (fraction)
const GROWTH_LO = -50; // per cent
const GROWTH_HI = 100; // per cent
const MATURITY_FLOOR = 0.7; // maturity multiplier range [0.7, 1.2]
const MATURITY_RANGE = 0.5;
const MATURITY_CAP_DAYS = 1460; // 4 years
const TILT_MIN = 0.5;
const TILT_MAX = 2.0;
const TILT_SHRINK = 8; // pseudo-count pulling a category's log-median toward the global one
const ODDS_CAP = 0.6;
const ODDS_FLOOR = 0.02;
const EXCLUDED_RATE = 0.02; // excluded-shape protocols keep 2% of fitted value
const UNKNOWN_AGE_DAYS = 365;
const LIVE_ROWS = 24; // live-token protocols the dashboard's Live view carries, by market cap

export type Lane = 'watchlist' | 'early' | 'below-floor' | 'excluded' | 'trading';
export type TokenStatus = 'pre-token' | 'trading';

export interface FitResult {
  n: number;
  intercept: number;
  slope: number;
  residual_sd: number;
}

export interface HeldOut {
  split: string;
  train_n: number;
  test_n: number;
  r2: number;
  median_ape: number;
  median_log_err: number;
}

export interface ModelSummary {
  version: string;
  fit: FitResult;
  held_out: HeldOut[];
  global_log_ratio: number;
  tilts: Record<string, number>;
  odds_base: number;
  odds_table: { group: string; age_lo: number; age_hi: number; n: number; group_rate: number; survival: number; odds: number }[];
  plan_rules: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  lane: Lane;
  token_status: TokenStatus;
  mcap_usd: number | null;
  implied_value_usd: number;
  model: {
    predicted_value_usd: number;
    launch_odds: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    category_tilt: number;
    fit_intercept: number;
    fit_slope: number;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  lane: Lane;
  token_status: TokenStatus;
  mcap_usd: number | null;
  implied_value_usd: number;
  predicted_value_usd: number;
  launch_odds: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  category_tilt: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelSummary;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  candidate_size: number;
  pre_token_size: number;
  trading_size: number;
  lane_counts: Record<Lane, number>;
  rows: RadarRow[];
  live: LiveRow[];
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Whole days from `listedAt` to the snapshot date; null when unknown or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** True when the record carries no token at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when the protocol's shape can be a launch at all: not an exchange, not a
 *  versioned pool, not a wrapped / staked / bridged product of a token that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAMES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** The broad peer group a protocol's launch odds are read from. */
export function peerGroup(p: SnapshotProtocol): string {
  const c = p.category ?? 'Other';
  if (c === 'Risk Curators' || c === 'Onchain Capital Allocator') return 'curator';
  if (c === 'Lending' || c === 'Yield' || c === 'Dexs' || c === 'RWA' || c === 'Derivatives' || c === 'CDP') return 'defi-core';
  if (c === 'Liquid Staking' || c === 'Restaking' || c === 'Bridge' || c === 'Canonical Bridge' || c === 'Chain') return 'infra';
  return 'other';
}

function ageBand(age: number | null): [number, number] {
  if (age === null || age < 365) return [0, 365];
  if (age < 1095) return [365, 1095];
  return [1095, 99999];
}

/** Ordinary least squares for y = a + b*x on paired arrays. */
function ols(xs: number[], ys: number[]): { intercept: number; slope: number } {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { intercept: my - slope * mx, slope };
}

/** R2, median absolute percentage error and median |log error| of a predictor on a set. */
function scoreSet(predict: (p: SnapshotProtocol) => number, rows: SnapshotProtocol[]): { r2: number; median_ape: number; median_log_err: number } {
  const errs: number[] = [];
  const apes: number[] = [];
  const ys: number[] = [];
  for (const p of rows) {
    const y = Math.log(p.mcap_usd!);
    ys.push(y);
    const e = predict(p) - y;
    errs.push(Math.abs(e));
    apes.push(Math.abs(Math.exp(e) - 1));
  }
  const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < rows.length; i++) {
    const e = predict(rows[i]!) - ys[i]!;
    ssRes += e * e;
    ssTot += (ys[i]! - mean) * (ys[i]! - mean);
  }
  return { r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot, median_ape: median(apes), median_log_err: median(errs) };
}

function hash01(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** A category's tilt from a training set: median log-ratio, shrunk toward the global one. */
function fitTilts(train: SnapshotProtocol[]): { tilts: Record<string, number>; globalLogRatio: number } {
  const logRatios = train.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const global = median(logRatios);
  const byCat = new Map<string, number[]>();
  for (const p of train) {
    const list = byCat.get(p.category ?? 'Other') ?? [];
    list.push(Math.log(p.mcap_usd! / p.tvl_usd));
    byCat.set(p.category ?? 'Other', list);
  }
  const tilts: Record<string, number> = {};
  for (const [cat, list] of byCat) {
    const shrunk = (list.length / (list.length + TILT_SHRINK)) * median(list) + (TILT_SHRINK / (list.length + TILT_SHRINK)) * global;
    tilts[cat] = clamp(Math.exp(shrunk - global), TILT_MIN, TILT_MAX);
  }
  return { tilts, globalLogRatio: global };
}

/** Fit the log-log line, the category tilts and both held-out tests from the snapshot's token protocols. */
export function fitModel(snapshot: Snapshot): { fit: FitResult; heldOut: HeldOut[]; globalLogRatio: number; tilts: Record<string, number> } {
  const token = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xs = token.map((p) => Math.log(p.tvl_usd));
  const ys = token.map((p) => Math.log(p.mcap_usd!));
  const { intercept, slope } = ols(xs, ys);
  const resid = token.map((p) => intercept + slope * Math.log(p.tvl_usd) - Math.log(p.mcap_usd!));
  const residSd = Math.sqrt(resid.reduce((s, e) => s + e * e, 0) / Math.max(1, token.length));
  const fit: FitResult = { n: token.length, intercept, slope, residual_sd: residSd };
  const { tilts, globalLogRatio } = fitTilts(token);

  // The predictor the held-out tests score: the fitted line, the tilt, the
  // growth term and the maturity term — everything except the launch odds,
  // which price a launch, not a market cap.
  const predictor = (tiltSet: Record<string, number>, a: number, b: number) => (p: SnapshotProtocol): number => {
    const growth = clamp(finite(p.change_7d, 0), GROWTH_LO, GROWTH_HI);
    const growthMult = 1 + GROWTH_WEIGHT * (growth / 100);
    const age = ageDays(snapshot.as_of, p.listed_at) ?? UNKNOWN_AGE_DAYS;
    const ageMult = MATURITY_FLOOR + MATURITY_RANGE * (Math.min(Math.max(age, 0), MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS);
    const tilt = p.category !== null && tiltSet[p.category] !== undefined ? tiltSet[p.category]! : 1;
    return a + b * Math.log(Math.max(1, p.tvl_usd)) + Math.log(growthMult * ageMult * tilt);
  };

  const heldOut: HeldOut[] = [];
  const hashTrain = token.filter((p) => hash01(p.slug) < 0.8);
  const hashTest = token.filter((p) => hash01(p.slug) >= 0.8);
  if (hashTrain.length >= 10 && hashTest.length >= 5) {
    const b = ols(hashTrain.map((p) => Math.log(p.tvl_usd)), hashTrain.map((p) => Math.log(p.mcap_usd!)));
    const t = fitTilts(hashTrain).tilts;
    const s = scoreSet(predictor(t, b.intercept, b.slope), hashTest);
    heldOut.push({ split: 'random 80/20 by slug hash', train_n: hashTrain.length, test_n: hashTest.length, r2: s.r2, median_ape: s.median_ape, median_log_err: s.median_log_err });
  }
  const wfTrain = token.filter((p) => p.listed_at !== null && p.listed_at < '2025-01-01');
  const wfTest = token.filter((p) => p.listed_at !== null && p.listed_at >= '2025-01-01');
  if (wfTrain.length >= 10 && wfTest.length >= 5) {
    const b = ols(wfTrain.map((p) => Math.log(p.tvl_usd)), wfTrain.map((p) => Math.log(p.mcap_usd!)));
    const t = fitTilts(wfTrain).tilts;
    const s = scoreSet(predictor(t, b.intercept, b.slope), wfTest);
    heldOut.push({ split: 'walk-forward: fit before 2025, test 2025+', train_n: wfTrain.length, test_n: wfTest.length, r2: s.r2, median_ape: s.median_ape, median_log_err: s.median_log_err });
  }
  return { fit, heldOut, globalLogRatio, tilts };
}

/**
 * Launch odds per peer group x age band, from the snapshot's own records.
 * odds = group token rate x age band's survival factor, capped at 0.60:
 * the survival factor is the band's still-pre-token share over the youngest
 * band's, so the oldest band's odds fall to about a third of the youngest's.
 */
export function oddsTable(snapshot: Snapshot): { table: ModelSummary['odds_table']; base: number } {
  const base = snapshot.protocols.filter((p) => !isPreToken(p)).length / Math.max(1, snapshot.protocols.length);
  const groups = ['curator', 'defi-core', 'infra', 'other'];
  const bands: [number, number][] = [[0, 365], [365, 1095], [1095, 99999]];
  const survival = new Map<string, number>();
  for (const [lo, hi] of bands) {
    const peers = snapshot.protocols.filter((p) => {
      const a = ageDays(snapshot.as_of, p.listed_at);
      return a !== null && a >= lo && a < hi;
    });
    survival.set(`${lo}`, peers.length === 0 ? 1 : peers.filter(isPreToken).length / peers.length);
  }
  const survivalMax = Math.max(...[...survival.values()], 0.01);
  const table: ModelSummary['odds_table'] = [];
  for (const g of groups) {
    const peers = snapshot.protocols.filter((p) => peerGroup(p) === g);
    const groupRate = peers.length === 0 ? base : peers.filter((p) => !isPreToken(p)).length / peers.length;
    for (const [lo, hi] of bands) {
      const cell = snapshot.protocols.filter((p) => {
        const a = ageDays(snapshot.as_of, p.listed_at);
        return peerGroup(p) === g && a !== null && a >= lo && a < hi;
      });
      const factor = (survival.get(`${lo}`) ?? 1) / survivalMax;
      const odds = clamp(groupRate * factor, ODDS_FLOOR, ODDS_CAP);
      table.push({ group: g, age_lo: lo, age_hi: hi, n: cell.length, group_rate: round4(groupRate), survival: round4(factor), odds: round4(odds) });
    }
  }
  return { table, base };
}

function launchOdds(p: SnapshotProtocol, snapshot: Snapshot, table: ModelSummary['odds_table']): number {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const [lo, hi] = ageBand(age);
  const cell = table.find((t) => t.group === peerGroup(p) && t.age_lo === lo && t.age_hi === hi);
  if (!cell) return ODDS_FLOOR;
  return cell.odds;
}

/** The fitted value before launch odds: exp(fit) x growth x maturity x category tilt. */
export function predictedValue(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fit: FitResult,
  tilts: Record<string, number>,
): { predicted: number; growthMult: number; ageMult: number; tilt: number } {
  const growth = clamp(finite(p.change_7d, 0), GROWTH_LO, GROWTH_HI);
  const growthMult = 1 + GROWTH_WEIGHT * (growth / 100);
  const age = ageDays(snapshot.as_of, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  const ageMult = MATURITY_FLOOR + MATURITY_RANGE * (Math.min(Math.max(age, 0), MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS);
  const tilt = p.category !== null && tilts[p.category] !== undefined ? tilts[p.category]! : 1;
  const predicted = Math.max(1, Math.exp(fit.intercept + fit.slope * Math.log(Math.max(1, p.tvl_usd))) * growthMult * ageMult * tilt);
  return { predicted, growthMult, ageMult, tilt };
}

function laneOf(p: SnapshotProtocol, snapshot: Snapshot): Lane {
  if (snapshot.watchlist.includes(p.slug)) return 'watchlist';
  if (!isPreToken(p)) return 'trading';
  if (!isRankable(p)) return 'excluded';
  if (p.tvl_usd >= snapshot.floor_usd) return 'early';
  return 'below-floor';
}

/** Capital for one farm position, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** Minimum hold, in days, from the protocol's age: younger reads need longer proof. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 45;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** What one transaction costs on a chain, in dollars — a rough tier from the chain's own fees. */
function gasUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 8;
  if (c.includes('bitcoin')) return 3;
  if (c.includes('solana')) return 0.1;
  if (c.includes('binance')) return 0.3;
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('blast') || c.includes('monad') || c.includes('avalanche') || c.includes('zksync') || c.includes('linea') || c.includes('scroll')) return 0.5;
  return 2;
}

function gasText(chain: string): string {
  const g = gasUsd(chain);
  return g < 1 ? `about $${g.toFixed(2)} of gas` : `about $${g} of gas`;
}

/** The category's core action, written so a reader can do it without guessing. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('cdp')) return `Deposit $${capital} of collateral into ${name}'s vault on ${chain} and mint its stable asset, keeping the position safely over-collateralised.`;
  if (c.includes('lend') || c.includes('collateral')) return `Lend $${capital} of USDC into ${name} on ${chain} and leave the supply open so the position ages.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and keep the position in range.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC into ${chain} through ${name}, then use the bridged funds inside its app instead of bridging straight back.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged trade, then close it the same week.`;
  if (c.includes('prediction')) return `Fund ${name} with $${capital} and place one market position on an outcome you have actually read about.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and hold the vault shares in the farming wallet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it for the full window.`;
  if (c.includes('rwa')) return `Mint $${capital} of the yield-bearing asset on ${name} (${chain}) and hold it instead of flipping it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the whole hold.`;
  if (c.includes('basis')) return `Deposit $${capital} into ${name}'s basis vault on ${chain} and leave the position through at least one funding cycle.`;
  if (c.includes('payment')) return `Route $${capital} of payments through ${name} on ${chain} across at least two separate weeks, keeping the receipts.`;
  if (c.includes('chain') || c.includes('liquid')) return `Use $${capital} of ${name} on ${chain} for its core function and keep the position open for the whole hold.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index on ${chain} and hold it for the full window instead of trading in and out.`;
  if (c.includes('launchpad')) return `Join ${name}'s next launch on ${chain} with $${capital} and hold the allocation through its vesting.`;
  if (c.includes('governance')) return `Lock $${capital} of voting power through ${name} on ${chain} and vote on at least one proposal during the hold.`;
  if (c.includes('privacy') || c.includes('ai') || c.includes('agent')) return `Use ${name}'s core feature on ${chain} with $${capital} and keep the activity in the same wallet for the whole hold.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open for the whole hold.`;
}

/**
 * One protocol's farm plan: seven steps, each carrying its own cost and time.
 * The plan is built from the protocol's own record — category, chains, TVL,
 * age — never from a hand-written list of names. Trading protocols get a
 * trade-the-token plan instead of a pre-launch one, and excluded shapes get
 * a watch-only plan that says so.
 */
export function farmSteps(p: SnapshotProtocol, lane: Lane, age: number | null): string[] {
  const name = p.name;
  const chain = chainOf(p);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasUsd(chain);
  const gasWeekly = gas < 1 ? 'under $1 of gas a week' : `about $${Math.round(gas)} of gas a week`;
  const wallet = 'Open a fresh wallet that holds only the farming funds, write its seed phrase on paper, and never reuse that wallet for anything else.';
  const weekly = 'Do one real action every week — a deposit, a borrow, a swap or a vote — so the wallet shows steady use instead of a single burst.';
  const claim = 'When a claim opens, use only the claim link the protocol itself publishes on its own page, and never pay anyone to claim for you.';
  const log = 'Write the wallet, the dates and every transaction hash in a farm log, so you can repeat the position or unwind it without guessing.';

  if (lane === 'trading') {
    return [
      `${wallet} Cost: under $3 of gas for the first transaction. Time: 5 minutes.`,
      `Buy $${capital} of ${name}'s token on ${chain} through its deepest pool, in two halves an hour apart to limit slippage. Cost: $${capital} plus ${gasText(chain)} and under 1% slippage. Time: 20 minutes.`,
      `Stake or lend half of the tokens through ${name}'s own app if it offers staking, and keep the other half liquid. Cost: ${gasText(chain)}. Time: 15 minutes.`,
      `Hold the position for at least ${hold} days and check the protocol's own rewards page once a week for new incentives. Cost: the $${capital} stays in the position. Time: ${hold} days, 10 minutes a week.`,
      `${claim} Cost: no fee to check, and never pay to claim. Time: 10 minutes.`,
      `${log} Cost: nothing but the log. Time: 5 minutes.`,
    ];
  }

  if (lane === 'excluded') {
    return [
      `${wallet} Cost: under $3 of gas for the first transaction. Time: 5 minutes.`,
      `Do not farm ${name} for a launch: it is an exchange, a versioned pool or a wrapped / staked product, so there is no new token to wait for. Cost: $0 — no position is needed. Time: 5 minutes to confirm on its own page.`,
      `If you already use ${name}, keep using it normally on ${chain} with money you can afford to lock for ${hold} days. Cost: whatever you already use, plus ${gasText(chain)}. Time: 15 minutes.`,
      `${weekly} Cost: ${gasWeekly}. Time: 10 minutes a week.`,
      `Check once a month whether ${name} has announced a token of its own, on its own page only. Cost: nothing. Time: 10 minutes a month.`,
      `${log} Cost: nothing but the log. Time: 5 minutes.`,
    ];
  }

  const second = secondChain !== null
    ? `Repeat the same position on ${secondChain} with half the capital, so the wallet shows use on two chains instead of one. Cost: $${Math.floor(capital / 2)} of capital and ${gasText(secondChain)}. Time: 15 minutes.`
    : `A week later, add a second deposit of $${Math.floor(capital / 2)} to the same position so the wallet shows repeated use, not one burst. Cost: $${Math.floor(capital / 2)} of capital and ${gasText(chain)}. Time: 10 minutes.`;

  return [
    `${wallet} Cost: under $3 of gas for the first transaction. Time: 5 minutes.`,
    `${actionFor(p, capital, chain)} Cost: $${capital} of capital and ${gasText(chain)}. Time: 15 minutes to set up.`,
    `${second}`,
    `${weekly} Cost: ${gasWeekly}. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, not just the first week. Cost: the $${capital} stays in the position. Time: ${hold} days.`,
    `Once a month, open ${name}'s own points or rewards page and read its announcements, so you know when a snapshot or a claim is coming. Cost: nothing. Time: 10 minutes a month.`,
    `${claim} ${log} Cost: no fee to check, and never pay to claim. Time: 10 minutes.`,
  ];
}

/** The whole board: every pre-token protocol, plus the live-token set by market cap. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { fit, heldOut, globalLogRatio, tilts } = fitModel(snapshot);
  const { table, base } = oddsTable(snapshot);
  const watch = new Set(snapshot.watchlist);

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS);
  const liveSlugs = new Set(live.map((p) => p.slug));

  const scored = snapshot.protocols.map((p) => {
    const lane = laneOf(p, snapshot);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const { predicted, growthMult, ageMult, tilt } = predictedValue(p, snapshot, fit, tilts);
    let implied: number;
    let odds = 0;
    if (lane === 'trading') {
      implied = liveSlugs.has(p.slug) ? 1 : 0;
    } else if (lane === 'excluded') {
      implied = Math.max(1, Math.round(predicted * EXCLUDED_RATE));
    } else {
      // The odds and the fitted value are rounded BEFORE the implied value
      // is computed from them, so the dashboard's recompute — which reads
      // only the stored, rounded figures — lands on the same dollar.
      odds = round4(launchOdds(p, snapshot, table));
      implied = Math.max(1, Math.round(Math.round(predicted) * odds));
    }
    return { p, lane, age, predicted: Math.round(predicted), odds, growthMult, ageMult, tilt, implied };
  });

  // Trading protocols outside the live set are not board rows at all; the
  // live set's rows sit at $1 by construction. Excluded rows must never
  // outrank a genuine candidate: cap them below the cheapest candidate.
  const kept = scored.filter((s) => s.implied > 0);
  const candidateMin = Math.min(...kept.filter((s) => s.lane === 'watchlist' || s.lane === 'early' || s.lane === 'below-floor').map((s) => s.implied));
  const excludedCap = Math.max(1, Math.floor(candidateMin * 0.5));
  for (const s of kept) if (s.lane === 'excluded' && s.implied > excludedCap) s.implied = excludedCap;

  const laneOrder: Record<Lane, number> = { watchlist: 0, early: 1, 'below-floor': 2, excluded: 3, trading: 4 };
  kept.sort(
    (a, b) =>
      b.implied - a.implied ||
      laneOrder[a.lane] - laneOrder[b.lane] ||
      b.predicted - a.predicted ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );

  const board: BoardRow[] = kept.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.age,
    listed_at: s.p.listed_at,
    lane: s.lane,
    token_status: isPreToken(s.p) ? 'pre-token' : 'trading',
    mcap_usd: s.p.mcap_usd,
    implied_value_usd: s.implied,
    model: {
      predicted_value_usd: s.predicted,
      launch_odds: s.odds,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.ageMult),
      category_tilt: round4(s.tilt),
      fit_intercept: round4(fit.intercept),
      fit_slope: round4(fit.slope),
    },
    farm_steps: farmSteps(s.p, s.lane, s.age),
  }));

  const laneCounts: Record<Lane, number> = { watchlist: 0, early: 0, 'below-floor': 0, excluded: 0, trading: 0 };
  for (const r of board) laneCounts[r.lane]++;
  const candidateSize = laneCounts.watchlist + laneCounts.early + laneCounts['below-floor'];
  const preTokenSize = snapshot.protocols.filter(isPreToken).length;

  const planRules =
    'Farm plans are built from the protocol record, never from a list of names: capital $50 / $100 / $150 / $250 by TVL band, hold 90 / 60 / 45 days by age, gas cost by chain (Ethereum about $8, Solana about $0.10, L2s about $0.50), a second position on the second chain when the protocol runs on two, one real action a week, claim only from the protocol\'s own published link, never pay to claim. Trading protocols get a trade-the-token plan; excluded shapes (exchange, versioned pool, wrapped / staked product) get a watch-only plan that says there is no launch to farm.';

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      version: MODEL_VERSION,
      fit,
      held_out: heldOut,
      global_log_ratio: round4(globalLogRatio),
      tilts,
      odds_base: round4(base),
      odds_table: table,
      plan_rules: planRules,
    },
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    candidate_size: candidateSize,
    pre_token_size: preTokenSize,
    trading_size: laneCounts.trading,
    lane_counts: laneCounts,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      lane: r.lane,
      token_status: r.token_status,
      mcap_usd: r.mcap_usd,
      implied_value_usd: r.implied_value_usd,
      predicted_value_usd: r.model.predicted_value_usd,
      launch_odds: r.model.launch_odds,
      growth_multiplier: r.model.growth_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      category_tilt: r.model.category_tilt,
      farm_steps: r.farm_steps,
    })),
    live: live.map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    })),
  };

  void watch;
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
