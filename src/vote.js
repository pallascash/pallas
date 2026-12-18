// Holder vote: which asset bridges into Pallas next. One vote per wallet, signed in Phantom,
// weighted by the wallet's $PALLAS balance when it votes. Wallets are stored only as keyed hashes.
import crypto from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
import { config } from '../config.js';
import { c, createKeyOnce } from './db.js';
import { bridge } from './bridge.js';

export const PROPOSAL = { id: 'next-asset-1', title: 'Which asset bridges into Pallas next', options: ['USDC', 'USDT', 'JUP', 'BONK'] };
export const voteMessage = (option, nonce) => `Pallas vote: ${PROPOSAL.id} ${option}\nnonce ${nonce}`;

let salt = null;
async function hashOf(owner) {
  if (!salt) { const k = await createKeyOnce('owner-salt', 'default', async () => ({ kind: 'hmac', secret: crypto.randomBytes(32).toString('hex') })); salt = Buffer.from(k.secret, 'hex'); }
  return crypto.createHmac('sha256', salt).update(new PublicKey(owner).toBase58()).digest('hex');
}

async function holding(owner) {
  if (!config.TOKEN_CA || !bridge.conn) return 0;
  const r = await bridge.conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(config.TOKEN_CA) }, 'confirmed');
  return r.value.reduce((t, a) => t + Number(a.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
}

export async function castVote({ owner, option, nonce, signature }) {
  if (!PROPOSAL.options.includes(option)) throw new Error('bad option');
  const n = Number(nonce);
  if (!Number.isFinite(n) || Math.abs(Date.now() - n) > 5 * 60_000) throw new Error('expired');
  const ok = ed25519.verify(Buffer.from(String(signature), 'base64'), new TextEncoder().encode(voteMessage(option, nonce)), new PublicKey(owner).toBytes());
  if (!ok) throw new Error('bad signature');
  const weight = await holding(owner);
  if (!(weight > 0)) throw new Error('no holding');
  await c('votes').updateOne({ proposal: PROPOSAL.id, voter: await hashOf(owner) }, { $set: { option, weight } }, { upsert: true });
  return results();
}

export async function results() {
  const rows = await c('votes').aggregate([{ $match: { proposal: PROPOSAL.id } }, { $group: { _id: '$option', weight: { $sum: '$weight' }, voters: { $sum: 1 } } }]).toArray();
  const total = rows.reduce((t, r) => t + r.weight, 0);
  return { ...PROPOSAL, total, voters: rows.reduce((t, r) => t + r.voters, 0), tally: PROPOSAL.options.map((o) => { const r = rows.find((x) => x._id === o); return { option: o, weight: r?.weight || 0, voters: r?.voters || 0 }; }) };
}
