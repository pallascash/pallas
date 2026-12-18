import crypto from 'node:crypto';
import { config } from '../config.js';
import { c } from './db.js';

export async function newChallenge() {
  const challenge = crypto.randomBytes(16).toString('hex');
  await c('faucet_pow').insertOne({ challenge, at: new Date() });
  return { challenge, bits: config.FAUCET_POW_BITS };
}

export function leadingZeroBits(buf) {
  let n = 0;
  for (const byte of buf) {
    if (byte === 0) { n += 8; continue; }
    n += Math.clz32(byte) - 24;
    break;
  }
  return n;
}

export async function claim({ address, challenge, nonce, ip }) {
  if (!/^[A-Za-z0-9]{20,600}$/.test(address || '')) throw new Error('bad address');
  const ch = await c('faucet_pow').findOneAndDelete({ challenge });
  if (!ch) throw new Error('expired');
  const h = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
  if (leadingZeroBits(h) < config.FAUCET_POW_BITS) throw new Error('bad proof');
  const since = new Date(Date.now() - config.FAUCET_WINDOW_HOURS * 3600_000);
  if (await c('faucet').findOne({ ip, at: { $gt: since } })) throw new Error('already claimed');
  await c('faucet').insertOne({ ip, address, amount: config.FAUCET_AMOUNT, status: 'queued', at: new Date() }); // unique per address
  return { status: 'queued' };
}
