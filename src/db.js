import { MongoClient } from 'mongodb';
import crypto from 'node:crypto';
import { config } from '../config.js';

let client = null;
let db = null;

export const c = (name) => db.collection(config.COLLECTION_PREFIX + name);
export const isReady = () => !!db;
export const rawDb = () => db;

export async function connect() {
  if (!config.MONGO_URL) {
    console.log('[db] MONGO_URL not set, running without storage');
    return null;
  }
  client = new MongoClient(config.MONGO_URL, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  db = client.db(config.MONGO_DB);
  await Promise.all([
    c('keys').createIndex({ role: 1, label: 1 }, { unique: true }),
    c('deposits').createIndex({ depositId: 1 }, { unique: true }),
    c('deposits').createIndex({ solSig: 1 }, { unique: true, sparse: true }),
    c('payouts').createIndex({ burnTxid: 1 }, { unique: true }),
    c('assets').createIndex({ splMint: 1 }, { unique: true }),
    c('faucet').createIndex({ ip: 1, at: -1 }),
    c('faucet').createIndex({ address: 1 }, { unique: true }),
    c('faucet_pow').createIndex({ challenge: 1 }, { unique: true }),
    c('faucet_pow').createIndex({ at: 1 }, { expireAfterSeconds: 900 }),
    c('events').createIndex({ at: -1 }),
    c('accounts').dropIndex('owner_1').catch(() => {}),
    c('nonces').dropIndex('owner_1_nonce_1').catch(() => {}),
    c('ledger').createIndex({ account: 1, splMint: 1 }),
  ]);
  await Promise.all([
    c('accounts').createIndex({ ownerHash: 1 }, { unique: true, partialFilterExpression: { ownerHash: { $exists: true } } }),
    c('nonces').createIndex({ ownerHash: 1, nonce: 1 }, { unique: true }),
    c('nonces').createIndex({ at: 1 }, { expireAfterSeconds: 600 }),
  ]);
  console.log(`[db] connected, collections prefixed "${config.COLLECTION_PREFIX}"`);
  return db;
}

// Keys: insert only. Nothing in this codebase updates or deletes a key document.
export async function getKey(role, label = 'default') {
  if (!db) return null;
  return c('keys').findOne({ role, label });
}

export async function createKeyOnce(role, label = 'default', make) {
  if (!db) throw new Error('storage required before any key is created');
  const existing = await getKey(role, label);
  if (existing) return existing;
  const material = await make();
  const doc = { role, label, ...material, createdAt: new Date() };
  try {
    await c('keys').insertOne(doc); // backed up before first use
  } catch (e) {
    if (e.code === 11000) return getKey(role, label); // created by a parallel boot, keep the stored one
    throw e;
  }
  return doc;
}

export function randomSeedHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export async function logEvent(kind, data) {
  if (!db) return;
  await c('events').insertOne({ kind, ...data, at: new Date() }).catch(() => {});
}
