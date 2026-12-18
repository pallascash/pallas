import { config } from '../config.js';
import { rpc, tryRpc } from './rpc.js';
import { c, isReady } from './db.js';

export const stats = {
  height: 0,
  lastBlockTime: 0,
  supply: 0,
  assetsIssued: 0,
  bridgedDeposits: 0,
  updatedAt: 0,
};

export async function refreshStats() {
  const info = await tryRpc('getblockchaininfo');
  if (info) {
    stats.height = info.blocks || 0;
    stats.supply = info.chainSupply?.chainValue ?? 0; // read from the node, not computed
    const tip = await tryRpc('getblock', [String(stats.height), 1]);
    if (tip) stats.lastBlockTime = tip.time || 0;
  }
  if (isReady()) {
    stats.assetsIssued = await c('assets').countDocuments({ issued: { $gt: 0 } });
    stats.bridgedDeposits = await c('deposits').countDocuments({ status: 'issued' });
  }
  stats.updatedAt = Date.now();
}

export function startStatsLoop() {
  const tick = () => refreshStats().catch(() => {}).finally(() => setTimeout(tick, config.STATS_POLL_MS));
  tick();
}

// Public view of a transaction: no shielded amounts or parties exist on chain to show.
export function publicTx(tx) {
  const orchard = tx.orchard || {};
  return {
    txid: tx.txid,
    version: tx.version,
    height: tx.height,
    time: tx.time,
    size: tx.size,
    transparentIn: (tx.vin || []).filter((v) => !v.coinbase).map((v) => ({ txid: v.txid, vout: v.vout })),
    coinbase: (tx.vin || []).some((v) => v.coinbase),
    transparentOut: (tx.vout || []).map((o) => ({ value: o.value, address: o.scriptPubKey?.addresses?.[0] || null })),
    shieldedActions: (orchard.actions || []).length,
    valueBalance: orchard.valueBalance ?? tx.valueBalance ?? 0,
    // ZIP 226 burns and ZIP 227 issuance are public by design; the node reports whether each is present
    burn: orchard.burnexists === true,
    issuance: tx.issuanceexists === true,
  };
}

export async function getBlock(hashOrHeight) {
  const b = await rpc('getblock', [String(hashOrHeight), 1]);
  return { hash: b.hash, height: b.height, time: b.time, size: b.size, tx: b.tx, previous: b.previousblockhash || null, next: b.nextblockhash || null };
}

export async function recentBlocks(n = 12) {
  if (!stats.height) return [];
  const out = [];
  for (let h = stats.height; h > Math.max(0, stats.height - n); h--) {
    const b = await tryRpc('getblock', [String(h), 1]);
    if (b) out.push({ height: b.height, hash: b.hash, time: b.time, txCount: (b.tx || []).length });
  }
  return out;
}

export async function getTx(txid) {
  const tx = await rpc('getrawtransaction', [txid, 1]);
  return publicTx(tx);
}

export async function listAssets() {
  if (!isReady()) return [];
  return c('assets').find({}, { projection: { _id: 0, issuanceKeyRef: 0 } }).sort({ createdAt: -1 }).toArray();
}
