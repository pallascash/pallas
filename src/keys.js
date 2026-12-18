import crypto from 'node:crypto';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { createKeyOnce, randomSeedHex } from './db.js';

// Transparent P2PKH on the fork. Custom Zebra networks use testnet address prefixes (0x1D25, "tm").
const P2PKH_PREFIX = Buffer.from([0x1d, 0x25]);

function hash160(buf) {
  return crypto.createHash('ripemd160').update(crypto.createHash('sha256').update(buf).digest()).digest();
}
function b58check(payload) {
  const ck = crypto.createHash('sha256').update(crypto.createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  return bs58.encode(Buffer.concat([payload, ck]));
}

export function transparentFromPriv(privHex) {
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.setPrivateKey(Buffer.from(privHex, 'hex'));
  const pub = ecdh.getPublicKey(null, 'compressed');
  return { pubkey: pub.toString('hex'), address: b58check(Buffer.concat([P2PKH_PREFIX, hash160(pub)])) };
}

function newTransparent() {
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.generateKeys();
  const priv = ecdh.getPrivateKey('hex').padStart(64, '0');
  return { kind: 'transparent', privHex: priv, ...transparentFromPriv(priv) };
}

// Called once on boot. Every key is inserted into Mongo before anything uses it.
export async function ensureBootKeys() {
  const coinbase = await createKeyOnce('coinbase', 'default', async () => newTransparent());
  const faucet = await createKeyOnce('faucet', 'default', async () => newTransparent());
  const nodeId = await createKeyOnce('node', 'identity', async () => ({ kind: 'node-identity', seedHex: randomSeedHex(32) }));
  return { coinbase, faucet, nodeId };
}

// One issuance key per bridged SPL mint. Spending key seed for the ZSA issuer.
export async function issuanceKeyFor(splMint) {
  return createKeyOnce('issuance', splMint, async () => ({ kind: 'zsa-issuance-seed', seedHex: randomSeedHex(32) }));
}

export async function activityWallet(n) {
  return createKeyOnce('activity', `w${n}`, async () => newTransparent());
}

export function bridgeKeypair(secret) {
  if (!secret) return null;
  try {
    const s = secret.trim();
    if (s.startsWith('[')) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
    return Keypair.fromSecretKey(bs58.decode(s));
  } catch {
    console.log('[bridge] BRIDGE_SOLANA_KEY could not be parsed (base58 or JSON array expected)');
    return null;
  }
}
