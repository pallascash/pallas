// Block producer: one block every TARGET_BLOCK_SECONDS from the node's own template.
// Optional block producer for a network run with proof of work disabled; the header carries an empty Equihash solution.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { rpc } from './rpc.js';

const rev = (hex) => Buffer.from(hex, 'hex').reverse();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const varint = (n) => (n < 0xfd ? Buffer.from([n]) : n <= 0xffff ? Buffer.concat([Buffer.from([0xfd]), Buffer.from([n & 255, n >> 8])]) : Buffer.concat([Buffer.from([0xfe]), u32(n)]));

export function blockFromTemplate(t) {
  const roots = t.defaultroots || {};
  const bits = Buffer.from(t.bits, 'hex').reverse();
  const header = Buffer.concat([
    u32(t.version), rev(t.previousblockhash), rev(roots.merkleroot), rev(roots.blockcommitmentshash || t.blockcommitmentshash),
    u32(t.curtime), bits, crypto.randomBytes(32), varint(1344), Buffer.alloc(1344),
  ]);
  const txs = [t.coinbasetxn.data, ...(t.transactions || []).map((x) => x.data)];
  return Buffer.concat([header, varint(txs.length), ...txs.map((d) => Buffer.from(d, 'hex'))]).toString('hex');
}

let paused = 0;
export const pauseProducer = () => { paused++; };
export const resumeProducer = () => { paused = Math.max(0, paused - 1); };

export function startProducer() {
  const tick = async () => {
    const started = Date.now();
    if (!paused) {
      try {
        const t = await rpc('getblocktemplate', [{}], 15000);
        const r = await rpc('submitblock', [blockFromTemplate(t)], 15000);
        if (r && r !== 'duplicate') console.log(`[producer] block ${t.height} ${r}`);
      } catch (e) {
        if (!/empty|syncs to the chain tip|ECONNREFUSED|fetch failed/i.test(e.message)) console.log('[producer]', e.message);
      }
    }
    setTimeout(tick, Math.max(500, config.TARGET_BLOCK_SECONDS * 1000 - (Date.now() - started)));
  };
  setTimeout(tick, 5000);
}
