// Empirical peer-calibrated pre-token valuation & farm-playbook engine.
// Standard library TypeScript (erasable syntax for Node 22+).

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

export interface CategoryComp {
  category: string;
  peer_count: number;
  multiple: number;
  low: number;
  high: number;
}

export interface BoardRow {
  rank: number;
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
  tier: 'watchlist' | 'early';
  age_days: number | null;
  peer_multiple: number;
  growth_mult: number;
  maturity_mult: number;
  chain_mult: number;
  readiness_score: number;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  farm_steps: string[];
}

export interface LiveCompRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  mcap_tvl_ratio: number;
}

export interface RadarOutput {
  as_of: string;
  source: string;
  floor_usd: number;
  model_name: string;
  global_median_multiple: number;
  total_protocols: number;
  watchlist_count: number;
  pretoken_universe_count: number;
  live_comp_count: number;
  category_comps: CategoryComp[];
  rows: BoardRow[];
  live: LiveCompRow[];
}

const DAY_MS = 86_400_000;
const MAX_BOARD_ROWS = 260;
const MAX_LIVE_ROWS = 40;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking|bridged?)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const EXCLUDED_EARLY_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Anchor BTC',
  'Decentralized BTC',
  'Stablecoin Wrapper',
]);
const WRAPPED_ASSET_SLUGS = new Set(['wbtc', 'usdt0', 'cbbtc', 'tbtc', 'solvbtc']);

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0.25;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const lo = sorted[base]!;
  const hi = sorted[Math.min(sorted.length - 1, base + 1)]!;
  return lo + (hi - lo) * rest;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || typeof data.as_of !== 'string' || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('Invalid snapshot JSON structure');
  }
  return {
    as_of: data.as_of,
    source: typeof data.source === 'string' ? data.source : 'DefiLlama snapshot',
    floor_usd: finiteOr(data.floor_usd, 50_000_000),
    protocols: data.protocols,
    watchlist: data.watchlist,
  };
}

function calibrateCategories(protocols: SnapshotProtocol[]): {
  globalMedian: number;
  globalLow: number;
  globalHigh: number;
  byCategory: Map<string, CategoryComp>;
  list: CategoryComp[];
  liveComps: LiveCompRow[];
} {
  const allRatios: number[] = [];
  const catBuckets = new Map<string, number[]>();
  const liveComps: LiveCompRow[] = [];

  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const rawRatio = p.mcap_usd / p.tvl_usd;
    const bounded = clamp(rawRatio, 0.08, 1.25);
    allRatios.push(bounded);
    const cat = p.category ?? 'Uncategorized';
    const arr = catBuckets.get(cat) ?? [];
    arr.push(bounded);
    catBuckets.set(cat, arr);
    liveComps.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl_ratio: Number(rawRatio.toFixed(3)),
    });
  }

  allRatios.sort((a, b) => a - b);
  const globalMedian = quantile(allRatios, 0.5);
  const globalLow = quantile(allRatios, 0.25);
  const globalHigh = quantile(allRatios, 0.75);

  const byCategory = new Map<string, CategoryComp>();
  const list: CategoryComp[] = [];
  const priorStrength = 3;

  for (const [cat, vals] of catBuckets.entries()) {
    vals.sort((a, b) => a - b);
    const n = vals.length;
    const w = n / (n + priorStrength);
    const med = Number((w * quantile(vals, 0.5) + (1 - w) * globalMedian).toFixed(4));
    const low = Number(Math.min(med, w * quantile(vals, 0.25) + (1 - w) * globalLow).toFixed(4));
    const high = Number(Math.max(med, w * quantile(vals, 0.75) + (1 - w) * globalHigh).toFixed(4));
    const comp: CategoryComp = { category: cat, peer_count: n, multiple: med, low, high };
    byCategory.set(cat, comp);
    list.push(comp);
  }

  list.sort((a, b) => b.peer_count - a.peer_count || a.category.localeCompare(b.category));
  liveComps.sort((a, b) => b.mcap_usd - a.mcap_usd || a.slug.localeCompare(b.slug));

  return {
    globalMedian: Number(globalMedian.toFixed(4)),
    globalLow: Number(globalLow.toFixed(4)),
    globalHigh: Number(globalHigh.toFixed(4)),
    byCategory,
    list,
    liveComps,
  };
}

function chainGasProfile(chains: string[]): { chain: string; gas: string } {
  const primary = chains[0] ?? 'Ethereum';
  const lowFeeL2 = new Set(['Arbitrum', 'Base', 'Optimism', 'Polygon', 'Blast', 'Scroll', 'Linea', 'Mode', 'Mantle', 'zkSync Era', 'Gnosis', 'Avalanche', 'BSC']);
  const ultraLow = new Set(['Solana', 'Sui', 'Aptos', 'Hyperliquid L1', 'Hyperliquid', 'Ton', 'Tron', 'Sei', 'Near']);
  if (ultraLow.has(primary)) return { chain: primary, gas: '$0.002-$0.02/tx' };
  if (lowFeeL2.has(primary)) return { chain: primary, gas: '$0.03-$0.25/tx' };
  if (primary === 'Ethereum') return { chain: primary, gas: '$2.50-$9.00/tx' };
  return { chain: primary, gas: '$0.05-$0.50/tx' };
}

function capitalBand(tvlUsd: number): string {
  if (tvlUsd >= 500_000_000) return '$2,500-$10,000';
  if (tvlUsd >= 100_000_000) return '$1,200-$5,000';
  if (tvlUsd >= 25_000_000) return '$500-$2,000';
  return '$250-$1,000';
}

function categoryActionVerb(category: string | null): { core: string; secondary: string } {
  switch (category) {
    case 'Dexs':
      return {
        core: 'provide concentrated spot LP in top-volume stable/blue-chip pairs and execute 3+ swaps/week',
        secondary: 'route organic swap volume across distinct fee tiers and claim LP fees periodically',
      };
    case 'Lending':
    case 'Uncollateralized Lending':
      return {
        core: 'supply core collateral (ETH/USDC) and maintain a conservative 35-45% LTV borrow loop',
        secondary: 'hold an active borrow + supply position across at least 2 market epochs',
      };
    case 'Restaking':
    case 'Liquid Restaking':
    case 'Liquid Staking':
    case 'Staking Pool':
      return {
        core: 'restake LST/ETH or native collateral into active AVS/operator vaults with points tracking',
        secondary: 'delegate across 2 active operators and keep principal staked past snapshot epochs',
      };
    case 'Derivatives':
    case 'Basis Trading':
    case 'Options':
    case 'Options Vault':
      return {
        core: 'deposit margin and execute delta-neutral maker/taker perpetual or basis trades weekly',
        secondary: 'allocate a portion to protocol LP/vault pools to stack both volume and TVL points',
      };
    case 'Risk Curators':
    case 'Yield':
    case 'Yield Aggregator':
    case 'Liquidity Manager':
    case 'Onchain Capital Allocator':
      return {
        core: 'deposit into curated flagship yield vaults and verify points/multiplier attribution on deposit',
        secondary: 'compound or rebalance across a second curated vault strategy every 14 days',
      };
    case 'RWA':
    case 'CDP':
    case 'CDP Manager':
    case 'Stablecoin Issuer':
      return {
        core: 'mint protocol stablecoin against T-bill/ETH collateral and stake into its savings module',
        secondary: 'hold minted stablecoin liquidity in ecosystem AMM pools for stacked loyalty multipliers',
      };
    case 'Prediction Market':
      return {
        core: 'place limit maker orders across active liquid markets to earn spread and volume points',
        secondary: 'maintain open positions across >=5 distinct event resolutions before claiming',
      };
    case 'AI Agents':
    case 'Decentralized AI':
      return {
        core: 'deploy or interact with live on-chain agent workflows and stake/delegate compute credits',
        secondary: 'run weekly automated inference/agent tasks so activity spans multiple calendar weeks',
      };
    case 'Launchpad':
    case 'Payments':
    case 'Privacy':
      return {
        core: 'complete verified deposits, transfers, or shielded interactions using native protocol rails',
        secondary: 'repeat qualifying transfers across 3+ weekly windows to avoid single-day sybil flags',
      };
    default:
      return {
        core: 'deposit qualifying liquidity into the primary audited pool and verify live points accrual',
        secondary: 'perform weekly active transactions (deposit, claim, rebalance) across distinct epochs',
      };
  }
}

export function buildFarmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const { chain, gas } = chainGasProfile(p.chains);
  const cap = capitalBand(p.tvl_usd);
  const actions = categoryActionVerb(p.category);
  const multiChainNote = p.chains.length > 1
    ? `split 70/30 across ${p.chains.slice(0, 2).join(' & ')}`
    : `keep wallet funded on ${chain}`;
  const ageNote = age !== null && age > 540
    ? 'mature TVL signals snapshot could fall anytime'
    : 'early-stage window favors multi-week consistency';

  return [
    `1. Setup & funding (10 min, cost ${gas}): Bridge ${cap} in USDC/ETH to ${chain}, verify official app domain and contract audits, and connect one dedicated farming wallet.`,
    `2. Core position (15 min, cost ${gas}): On ${p.name}, ${actions.core} (${multiChainNote}); stay >=2x above minimum dust thresholds.`,
    `3. Secondary activity (10 min/wk, cost ~${gas}): Maintain weekly cadence—${actions.secondary}—because ${ageNote}.`,
    `4. Governance & loyalty (5 min/wk, cost $0-${gas}): Claim epoch badges, bind referral/points profile if offered, and vote on any off-chain proposals.`,
    `5. Risk & exit check (5 min/wk, cost ${gas}): Track 7d TVL (${p.change_7d === null ? 'n/a' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`}); unwind if TVL drops >30% in 7d or post-TGE unlock.`,
  ];
}

function isRankablePreToken(p: SnapshotProtocol): boolean {
  if (p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_EARLY_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name) || VERSIONED_NAME.test(p.name) || WRAPPED_OR_STAKED.test(p.name)) return false;
  if (WRAPPED_ASSET_SLUGS.has(p.slug.toLowerCase())) return false;
  return true;
}

export function buildRadar(snapshot: Snapshot): RadarOutput {
  const cal = calibrateCategories(snapshot.protocols);
  const watchlistSet = new Set(snapshot.watchlist);

  const candidates: BoardRow[] = [];
  let pretokenUniverse = 0;

  for (const p of snapshot.protocols) {
    const onWatchlist = watchlistSet.has(p.slug);
    if (p.gecko_id === null && p.symbol === null && p.mcap_usd === null) pretokenUniverse += 1;
    if (!onWatchlist && !isRankablePreToken(p)) continue;

    const comp = cal.byCategory.get(p.category ?? 'Uncategorized') ?? {
      category: p.category ?? 'Uncategorized',
      peer_count: 0,
      multiple: cal.globalMedian,
      low: cal.globalLow,
      high: cal.globalHigh,
    };

    const age = ageDays(snapshot.as_of, p.listed_at);
    const growthPct = clamp(finiteOr(p.change_7d, 0), -60, 120);
    const growthMult = Number((1 + (growthPct / 100) * 0.45).toFixed(4));
    const ageVal = clamp(age ?? 365, 0, 1095);
    const maturityMult = Number((0.65 + (ageVal / 1095) * 0.45).toFixed(4));
    const chainMult = Number((1 + Math.min(Math.max(p.chains.length - 1, 0), 5) * 0.035).toFixed(4));

    const combinedMult = growthMult * maturityMult * chainMult;
    const implied = Math.max(1, Math.round(p.tvl_usd * comp.multiple * combinedMult));
    const impliedLow = Math.max(1, Math.round(p.tvl_usd * comp.low * combinedMult));
    const impliedHigh = Math.max(implied, Math.round(p.tvl_usd * comp.high * combinedMult));

    const tvlScore = clamp((Math.log10(Math.max(p.tvl_usd, 1_000_000)) - 6.7) * 16, 0, 40);
    const ageScore = (ageVal / 1095) * 35;
    const momScore = clamp(((growthPct + 30) / 100) * 25, 0, 25);
    const readiness = Math.round(tvlScore + ageScore + momScore);

    candidates.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      tier: onWatchlist ? 'watchlist' : 'early',
      age_days: age,
      peer_multiple: comp.multiple,
      growth_mult: growthMult,
      maturity_mult: maturityMult,
      chain_mult: chainMult,
      readiness_score: readiness,
      implied_value_usd: implied,
      implied_low_usd: impliedLow,
      implied_high_usd: impliedHigh,
      farm_steps: buildFarmPlan(p, age),
    });
  }

  candidates.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug.localeCompare(b.slug);
  });

  // Always keep every watchlist protocol, and fill remaining capacity up to MAX_BOARD_ROWS with highest implied early protocols.
  const selected = candidates.filter((r) => r.tier === 'watchlist');
  for (const r of candidates) {
    if (r.tier === 'early' && selected.length < MAX_BOARD_ROWS) {
      selected.push(r);
    }
  }
  selected.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug.localeCompare(b.slug);
  });

  for (let i = 0; i < selected.length; i++) {
    selected[i]!.rank = i + 1;
  }

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_name: 'empirical-peer-bayesian-v1',
    global_median_multiple: cal.globalMedian,
    total_protocols: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    pretoken_universe_count: pretokenUniverse,
    live_comp_count: cal.liveComps.length,
    category_comps: cal.list,
    rows: selected,
    live: cal.liveComps.slice(0, MAX_LIVE_ROWS),
  };
}

export function validateBoard(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) {
    return `Row count ${rows.length} must be between 100 and 4000`;
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const values = new Set<number>();
  let prevValue = Infinity;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!known.has(row.slug)) return `Unknown slug: ${row.slug}`;
    if (seen.has(row.slug)) return `Duplicate slug: ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `Rank mismatch at ${i}: got ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) {
      return `Invalid implied_value_usd at ${row.slug}: ${row.implied_value_usd}`;
    }
    if (row.implied_value_usd > prevValue) {
      return `Sort violation at rank ${row.rank}: ${row.implied_value_usd} > ${prevValue}`;
    }
    prevValue = row.implied_value_usd;
    values.add(row.implied_value_usd);

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `Invalid farm_steps length for ${row.slug}`;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `Farm step length out of bounds (20..600) for ${row.slug}`;
      }
    }
  }

  if (values.size < 2) return 'Implied values must differentiate protocols';
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `Missing watchlist slug: ${w}`;
  }
  return null;
}

export function renderDataScript(output: RadarOutput): string {
  return `window.__RADAR_DATA__ = ${JSON.stringify(output)};\n`;
}
