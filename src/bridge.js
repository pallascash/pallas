import crypto from 'node:crypto';
import { Connection, PublicKey, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction, getMint, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID,
  NATIVE_MINT, createInitializeAccount3Instruction, createCloseAccountInstruction, ACCOUNT_SIZE,
} from '@solana/spl-token';
import { SystemProgram } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
import { config, solanaRpcUrl } from '../config.js';
import { c, isReady, logEvent } from './db.js';
import { bridgeKeypair } from './keys.js';
import { createKeyOnce } from './db.js';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { tryRpc } from './rpc.js';
import { zsa, txToolAvailable } from './txtool.js';

const MEMO_PROGRAMS = new Set(['Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo', 'MemoSq4gqABAXKb96qWH1F9ERdk2odCFoxVxJiW5iYS']);
const BURN_TAG = Buffer.from('BRG1'); // OP_RETURN payload: "BRG1" + 32 byte Solana pubkey

export const bridge = { enabled: false, wallet: null, conn: null, paused: new Set() };

export async function initBridge() {
  let url = solanaRpcUrl();
  if (!isReady()) {
    console.log('[bridge] idle until MONGO_URL is set');
    return false;
  }
  // BRIDGE_SOLANA_KEY if given, otherwise the app makes the bridge wallet once and backs it up first
  let kp = bridgeKeypair(config.BRIDGE_SOLANA_KEY);
  if (!kp) {
    const k = await createKeyOnce('bridge-solana', 'default', async () => {
      const n = Keypair.generate();
      return { kind: 'solana', pubkey: n.publicKey.toBase58(), secret: bs58.encode(n.secretKey) };
    });
    kp = Keypair.fromSecretKey(bs58.decode(k.secret));
  }
  // use Helius when it answers, otherwise the public mainnet RPC
  const PUBLIC = 'https://api.mainnet-beta.solana.com';
  const works = async (u) => { try { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' }); const j = await r.json(); return typeof j.result === 'number'; } catch { return false; } };
  if (!url || !(await works(url))) { if (url) console.log('[bridge] Helius unavailable, using the public mainnet RPC'); url = PUBLIC; }
  bridge.conn = new Connection(url, { commitment: 'finalized', wsEndpoint: url.replace('https://', 'wss://') });
  bridge.wallet = kp;
  bridge.enabled = true;
  console.log(`[bridge] wallet ${kp.publicKey.toBase58()}`);
  return true;
}

async function tokenProgramOf(mint) {
  const info = await bridge.conn.getAccountInfo(mint, 'finalized');
  if (!info) throw new Error('mint not found');
  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  if (info.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
  throw new Error('not an SPL mint');
}

async function vaultFor(mintStr) {
  const mint = new PublicKey(mintStr);
  const programId = await tokenProgramOf(mint);
  const m = await getMint(bridge.conn, mint, 'finalized', programId);
  const ata = getAssociatedTokenAddressSync(mint, bridge.wallet.publicKey, true, programId);
  return { mint, programId, decimals: m.decimals, ata };
}

// user asks for a deposit. Memo carries a one-time id, never the shielded address.
export async function createDeposit({ mint, amount, shieldedAddress, account }) {
  if (!bridge.enabled) throw new Error('unavailable');
  const acct = Number.isInteger(Number(account)) && Number(account) > 0 ? Number(account) : null;
  if (!acct && !/^[A-Za-z0-9]{20,600}$/.test(shieldedAddress || '')) throw new Error('bad address');
  const v = await vaultFor(mint);
  const raw = BigInt(Math.round(Number(amount) * 10 ** v.decimals));
  if (raw <= 0n) throw new Error('bad amount');
  const depositId = crypto.randomBytes(12).toString('hex');
  await c('deposits').insertOne({
    depositId, splMint: mint, decimals: v.decimals, amountRaw: raw.toString(), shieldedAddress: shieldedAddress || null, account: acct,
    vault: v.ata.toBase58(), tokenProgram: v.programId.toBase58(), status: 'awaiting', createdAt: new Date(),
  });
  await c('vaults').updateOne({ vault: v.ata.toBase58() }, { $setOnInsert: { vault: v.ata.toBase58(), splMint: mint, tokenProgram: v.programId.toBase58(), lastSig: null, createdAt: new Date() } }, { upsert: true });
  watchVault(v.ata.toBase58());
  return { depositId, vault: v.ata.toBase58(), vaultOwner: bridge.wallet.publicKey.toBase58(), memo: depositId, decimals: v.decimals, amountRaw: raw.toString(), tokenProgram: v.programId.toBase58() };
}

const watched = new Map();
function watchVault(vault) {
  if (watched.has(vault)) return;
  const sub = bridge.conn.onAccountChange(new PublicKey(vault), () => scanVault(vault).catch(() => {}), 'finalized');
  watched.set(vault, sub);
}

// Errors raised before the tool builds or sends anything: the node was not reachable yet, so retrying cannot issue twice.
const SAFE_RETRY = /simulation|insufficient|not found|missing|failed to get target height|Connection refused|connection error|error sending request|tcp connect|Block rejected|node refused/i;

// Deposits parked because the node was down at the time go back in the queue.
export async function requeueSafe() {
  const r = await c('deposits').updateMany({ status: 'issue_check', lastError: SAFE_RETRY }, { $set: { status: 'received' } });
  return r.modifiedCount || 0;
}

async function scanVault(vault) {
  const v = await c('vaults').findOne({ vault });
  if (!v) return;
  const sigs = await bridge.conn.getSignaturesForAddress(new PublicKey(vault), { until: v.lastSig || undefined, limit: 200 }, 'finalized');
  for (const s of sigs.reverse()) {
    if (s.err) continue;
    const tx = await bridge.conn.getParsedTransaction(s.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    if (!tx) continue;
    const memos = tx.transaction.message.instructions
      .filter((ix) => MEMO_PROGRAMS.has(ix.programId.toBase58()))
      .map((ix) => (typeof ix.parsed === 'string' ? ix.parsed : '')).join(' ') + ' ' + (tx.meta.logMessages || []).filter((l) => l.startsWith('Program log: ')).map((l) => l.slice(13)).join(' ');
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    const idx = keys.indexOf(vault);
    const pre = tx.meta.preTokenBalances.find((b) => b.accountIndex === idx);
    const post = tx.meta.postTokenBalances.find((b) => b.accountIndex === idx);
    const received = BigInt(post?.uiTokenAmount.amount || '0') - BigInt(pre?.uiTokenAmount.amount || '0');
    if (received <= 0n) continue;
    const dep = await c('deposits').findOne({ vault, status: 'awaiting', depositId: { $in: memos.split(/\s+/).filter(Boolean) } });
    if (!dep) { await logEvent('bridge_unmatched_deposit', { vault, sig: s.signature, raw: received.toString() }); continue; }
    try {
      await c('deposits').updateOne({ _id: dep._id, status: 'awaiting' }, { $set: { status: 'received', solSig: s.signature, receivedRaw: received.toString(), receivedAt: new Date() } });
    } catch (e) { if (e.code !== 11000) throw e; }
  }
  if (sigs.length) await c('vaults').updateOne({ vault }, { $set: { lastSig: sigs[sigs.length - 1].signature } });
  await processReceived();
}

// create the ZSA asset for a mint on first use, then issue to the user.
async function processReceived() {
  const list = await c('deposits').find({ status: 'received' }).limit(20).toArray();
  if (!list.length) return;
  // only issue while the node answers, so a restart never parks a deposit
  const info = await tryRpc('getblockchaininfo');
  if (!info || !(info.blocks > 0)) return;
  for (const d0 of list) {
    if (bridge.paused.has(d0.splMint)) continue;
    // claim it first so no other loop can issue the same deposit twice
    const d = await c('deposits').findOneAndUpdate({ _id: d0._id, status: 'received' }, { $set: { status: 'issuing', issuingAt: new Date() } }, { returnDocument: 'after' });
    if (!d) continue;
    await c('assets').updateOne({ splMint: d.splMint }, { $setOnInsert: { splMint: d.splMint, decimals: d.decimals, description: `spl:${d.splMint}`, assetId: null, issued: 0, burned: 0, issuedRaw: '0', burnedRaw: '0', createdAt: new Date() } }, { upsert: true });
    if (!txToolAvailable() || d.account == null) { await c('deposits').updateOne({ _id: d._id }, { $set: { status: 'received' } }); continue; }
    try {
      const r = await zsa('zsa-issue', { desc: `spl:${d.splMint}`, amount: d.receivedRaw, to: d.account });
      await c('deposits').updateOne({ _id: d._id, status: 'issuing' }, { $set: { status: 'issued', issueTxid: r.txid, assetId: r.asset, issuedAt: new Date() } });
      const a = await c('assets').findOne({ splMint: d.splMint });
      await c('assets').updateOne({ splMint: d.splMint }, { $set: { issuedRaw: (BigInt(a.issuedRaw) + BigInt(d.receivedRaw)).toString(), assetId: r.asset }, $inc: { issued: 1 } });
      await logEvent('bridge_issued', { depositId: d.depositId, txid: r.txid, asset: r.asset });
    } catch (e) {
      // only a failure before broadcast returns it to the queue; anything else waits for a manual check
      await c('deposits').updateOne({ _id: d._id }, { $set: { status: SAFE_RETRY.test(e.message) ? 'received' : 'issue_check', lastError: String(e.message).slice(0, 300) } });
      await logEvent('bridge_issue_error', { depositId: d.depositId, error: String(e.message).slice(0, 500) });
    }
  }
}

export async function scanNow() {
  for (const v of await c('vaults').find({}).toArray()) await scanVault(v.vault);
}

// A burn the app saw or made: queue its payout once, keyed by burn txid.
export async function queuePayout({ burnTxid, splMint, amountRaw, to, toHash = null, native = false }) {
  try {
    await c('payouts').insertOne({ burnTxid, splMint, amountRaw: String(amountRaw), to, toHash, native, status: 'pending', sigs: [], createdAt: new Date() });
  } catch (e) { if (e.code !== 11000) throw e; }
  await processPayouts();
  return c('payouts').findOne({ burnTxid });
}

// Out: burns at least BURN_CONFIRMATIONS deep, with an OP_RETURN "BRG1"+solana pubkey in the same tx.
export function parseBurnTarget(tx) {
  for (const o of tx.vout || []) {
    const hex = o.scriptPubKey?.hex || '';
    if (!hex.startsWith('6a')) continue;
    const data = Buffer.from(hex.slice(4), 'hex'); // 6a + pushlen
    if (data.length === 36 && data.subarray(0, 4).equals(BURN_TAG)) return new PublicKey(data.subarray(4)).toBase58();
  }
  return null;
}

export async function scanBurns(tipHeight) {
  const state = (await c('meta').findOne({ _id: 'burnscan' })) || { height: 0 };
  const safe = tipHeight - config.BURN_CONFIRMATIONS;
  for (let h = state.height + 1; h <= safe; h++) {
    const b = await tryRpc('getblock', [String(h), 2]);
    if (!b) return;
    for (const tx of b.tx || []) {
      const burns = tx.orchard?.burn || tx.burn || [];
      if (!burns.length) continue;
      const to = parseBurnTarget(tx);
      for (const burn of burns) {
        const asset = await c('assets').findOne({ assetId: burn.assetBase || burn.asset });
        if (!asset || !to) continue;
        try {
          await c('payouts').insertOne({ burnTxid: tx.txid, splMint: asset.splMint, amountRaw: String(burn.amount ?? burn.value), to, status: 'pending', sigs: [], height: h, createdAt: new Date() });
        } catch (e) { if (e.code !== 11000) throw e; }
      }
    }
    await c('meta').updateOne({ _id: 'burnscan' }, { $set: { height: h } }, { upsert: true });
  }
  await processPayouts();
}

let payoutsRunning = false;
export async function processPayouts() {
  if (payoutsRunning) return;
  payoutsRunning = true;
  try { await payoutPass(); } finally { payoutsRunning = false; }
}

async function burnDepth(txid) {
  const tx = await tryRpc('getrawtransaction', [txid, 1]);
  const tip = await tryRpc('getblockcount');
  if (!tx || tx.height == null || tip == null) return 0;
  return tip - tx.height + 1;
}

async function payoutPass() {
  const list = await c('payouts').find({ status: { $in: ['pending', 'retry'] } }).limit(10).toArray();
  for (const p of list) {
    if (bridge.paused.has(p.splMint)) continue;
    if ((await burnDepth(p.burnTxid)) < config.BURN_CONFIRMATIONS) continue; // burn must be buried first
    // never pay twice: if an earlier attempt landed, mark done
    if (p.sigs.length) {
      const st = await bridge.conn.getSignatureStatuses(p.sigs, { searchTransactionHistory: true });
      const ok = st.value.findIndex((x) => x && !x.err && x.confirmationStatus);
      if (ok >= 0) { await c('payouts').updateOne({ _id: p._id }, { $set: { status: 'paid', sig: p.sigs[ok], paidAt: new Date() }, $unset: { to: '', toHash: '' } }); continue; }
    }
    try {
      const sig = await sendPayout(p);
      await c('payouts').updateOne({ _id: p._id }, { $set: { status: 'paid', sig, paidAt: new Date() }, $unset: { to: '', toHash: '' } });
      const a = await c('assets').findOne({ splMint: p.splMint });
      await c('assets').updateOne({ splMint: p.splMint }, { $set: { burnedRaw: (BigInt(a.burnedRaw) + BigInt(p.amountRaw)).toString() }, $inc: { burned: 1 } });
    } catch (e) {
      await c('payouts').updateOne({ _id: p._id }, { $set: { status: 'retry', lastError: String(e.message).slice(0, 300) } });
    }
  }
}

async function sendPayout(p) {
  const v = await vaultFor(p.splMint);
  const to = new PublicKey(p.to);
  const { blockhash, lastValidBlockHeight } = await bridge.conn.getLatestBlockhash('finalized'); // fresh every attempt
  const tx = new Transaction({ feePayer: bridge.wallet.publicKey, blockhash, lastValidBlockHeight });
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }));
  const signers = [bridge.wallet];
  if (v.mint.equals(NATIVE_MINT) && p.native) {
    // unwrap through a one shot wSOL account owned by the bridge, then send plain SOL
    const tmp = Keypair.generate();
    const rent = await bridge.conn.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
    tx.add(
      SystemProgram.createAccount({ fromPubkey: bridge.wallet.publicKey, newAccountPubkey: tmp.publicKey, lamports: rent, space: ACCOUNT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeAccount3Instruction(tmp.publicKey, NATIVE_MINT, bridge.wallet.publicKey),
      createTransferCheckedInstruction(v.ata, v.mint, tmp.publicKey, bridge.wallet.publicKey, BigInt(p.amountRaw), v.decimals, [], v.programId),
      createCloseAccountInstruction(tmp.publicKey, bridge.wallet.publicKey, bridge.wallet.publicKey),
      SystemProgram.transfer({ fromPubkey: bridge.wallet.publicKey, toPubkey: to, lamports: BigInt(p.amountRaw) }),
    );
    signers.push(tmp);
  } else {
    const dest = getAssociatedTokenAddressSync(v.mint, to, true, v.programId);
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(bridge.wallet.publicKey, dest, to, v.mint, v.programId),
      createTransferCheckedInstruction(v.ata, v.mint, dest, bridge.wallet.publicKey, BigInt(p.amountRaw), v.decimals, [], v.programId),
    );
  }
  tx.sign(...signers);
  const sim = await bridge.conn.simulateTransaction(tx);
  if (sim.value.err) throw new Error(`simulation failed: ${JSON.stringify(sim.value.err)}`);
  const sig = await bridge.conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  await c('payouts').updateOne({ _id: p._id }, { $push: { sigs: sig } });
  await bridge.conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'finalized');
  return sig;
}

// Invariant, every block: chain supply of each bridged asset == vault balance.
export async function checkInvariant() {
  const assets = await c('assets').find({ assetId: { $ne: null } }).toArray();
  for (const a of assets) {
    const st = await tryRpc('getassetstate', [a.assetId]);
    if (!st) continue;
    const onChain = BigInt(st.total_supply ?? st.totalSupply ?? st.amount ?? 0) - 0n;
    const v = await vaultFor(a.splMint);
    const bal = BigInt((await bridge.conn.getTokenAccountBalance(v.ata, 'finalized')).value.amount);
    // the vault must always cover what is on Pallas plus withdrawals still being paid out;
    // deposits not yet minted only add to the vault, so more in the vault is fine
    const owed = (await c('payouts').find({ splMint: a.splMint, status: { $ne: 'paid' } }).toArray()).reduce((t, p) => t + BigInt(p.amountRaw), 0n);
    if (bal < onChain + owed) {
      if (!bridge.paused.has(a.splMint)) console.error(`[bridge] SUPPLY MISMATCH ${a.splMint}: chain ${onChain} owed ${owed} vault ${bal}, paused`);
      bridge.paused.add(a.splMint);
      await logEvent('bridge_supply_mismatch', { splMint: a.splMint, onChain: onChain.toString(), vault: bal.toString() });
    } else bridge.paused.delete(a.splMint);
  }
}

export function startBridgeLoops(getHeight) {
  if (!bridge.enabled) return;
  c('vaults').find({}).forEach((v) => watchVault(v.vault));
  let lastH = 0;
  const loop = async () => {
    try {
      await requeueSafe();
      for (const v of await c('vaults').find({}).toArray()) await scanVault(v.vault);
      const h = getHeight();
      if (h && h !== lastH) { lastH = h; await scanBurns(h); await checkInvariant(); }
    } catch (e) { console.log('[bridge]', e.message); }
    setTimeout(loop, config.VAULT_POLL_MS);
  };
  loop();
}

export async function depositStatus(depositId) {
  const d = await c('deposits').findOne({ depositId }, { projection: { _id: 0, shieldedAddress: 0 } });
  return d;
}

// Wallets are never stored readable: each one is kept as an HMAC under a secret made once and backed up (insert only).
let salt = null;
async function ownerKey(owner) {
  if (!salt) {
    const k = await createKeyOnce('owner-salt', 'default', async () => ({ kind: 'hmac', secret: crypto.randomBytes(32).toString('hex') }));
    salt = Buffer.from(k.secret, 'hex');
  }
  return crypto.createHmac('sha256', salt).update(new PublicKey(owner).toBase58()).digest('hex');
}
const rid = () => crypto.randomBytes(12).toString('hex');

// Moves any readable wallet field to its keyed hash and removes the readable copy.
export async function scrubStoredWallets() {
  for (const a of await c('accounts').find({ owner: { $exists: true } }).toArray()) {
    const h = await ownerKey(a.owner);
    await c('accounts').updateOne({ _id: a._id }, { $set: { ownerHash: h }, $unset: { owner: '' } });
  }
  await c('ledger').updateMany({}, { $unset: { txid: '', kind: '', at: '' } });
  await c('nonces').deleteMany({});
  await c('payouts').updateMany({ status: 'paid', to: { $exists: true } }, { $unset: { to: '' } });
}

// Each Solana wallet gets its own shielded account in the bridge wallet, made once and never reused.
export async function accountFor(owner) {
  const key = await ownerKey(owner);
  const had = await c('accounts').findOne({ ownerHash: key });
  if (had) return had.account;
  const n = await c('meta').findOneAndUpdate({ _id: 'account_seq' }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
  const account = 100 + (n.n ?? n.value?.n);
  try { await c('accounts').insertOne({ _id: rid(), ownerHash: key, account }); }
  catch (e) { if (e.code === 11000) return (await c('accounts').findOne({ ownerHash: key })).account; throw e; }
  return account;
}

const WSOL = 'So11111111111111111111111111111111111111112';

async function rawBalance(account, splMint) {
  const dep = await c('deposits').find({ account, splMint, status: 'issued' }).toArray();
  let raw = dep.reduce((t, d) => t + BigInt(d.receivedRaw || d.amountRaw), 0n);
  for (const l of await c('ledger').find({ account, splMint }).toArray()) raw += BigInt(l.raw);
  return raw;
}

export async function balanceOf(owner) {
  const key = await ownerKey(owner);
  const a = await c('accounts').findOne({ ownerHash: key });
  if (!a) return { balances: [], pending: [], withdrawals: [] };
  const raw = await rawBalance(a.account, WSOL);
  const deps = await c('deposits').find({ account: a.account, status: { $in: ['received', 'issuing', 'issue_check'] } }).sort({ createdAt: -1 }).limit(20).toArray();
  const outs = await c('payouts').find({ toHash: key, status: { $ne: 'paid' } }).sort({ createdAt: -1 }).limit(10).toArray();
  return {
    balances: raw > 0n ? [{ splMint: WSOL, decimals: 9, raw: raw.toString() }] : [],
    pending: deps.map((d) => ({ depositId: d.depositId, splMint: d.splMint, amountRaw: d.amountRaw, decimals: d.decimals, status: d.status })),
    withdrawals: outs.map((p) => ({ amountRaw: p.amountRaw, burnTxid: p.burnTxid })),
  };
}

// Phantom signs a plain text message; the nonce is a millisecond timestamp used once.
async function checkSigned(owner, message, nonce, signature) {
  const n = Number(nonce);
  if (!Number.isFinite(n) || Math.abs(Date.now() - n) > 5 * 60_000) throw new Error('expired');
  const ok = ed25519.verify(Buffer.from(String(signature), 'base64'), new TextEncoder().encode(message), new PublicKey(owner).toBytes());
  if (!ok) throw new Error('bad signature');
  try { await c('nonces').insertOne({ _id: rid(), ownerHash: await ownerKey(owner), nonce: n, at: new Date() }); } catch (e) { if (e.code === 11000) throw new Error('used'); throw e; }
}

async function withAccountLock(owner, fn) {
  const ownerHash = await ownerKey(owner);
  const a = await c('accounts').findOneAndUpdate({ ownerHash, $or: [{ busy: { $ne: true } }, { busyAt: { $lt: new Date(Date.now() - 20 * 60_000) } }] }, { $set: { busy: true, busyAt: new Date() } }, { returnDocument: 'after' });
  const doc = a?.value !== undefined ? a.value : a;
  if (!doc) throw new Error('busy');
  try { return await fn(doc); } finally { await c('accounts').updateOne({ ownerHash }, { $set: { busy: false }, $unset: { busyAt: '' } }); }
}

const toRaw = (amount) => { const r = BigInt(Math.round(Number(amount) * 1e9)); if (!(r > 0n)) throw new Error('bad amount'); return r; };

export const sendMessage = (amount, to, nonce) => `Pallas: send ${amount} SOL privately to ${to}\nnonce ${nonce}`;
export const withdrawMessage = (amount, owner, nonce) => `Pallas: withdraw ${amount} SOL to ${owner}\nnonce ${nonce}`;

export async function privateSend({ owner, to, amount, nonce, signature }) {
  const from = new PublicKey(owner).toBase58();
  const dest = new PublicKey(to).toBase58();
  if (from === dest) throw new Error('same wallet');
  await checkSigned(from, sendMessage(amount, dest, nonce), nonce, signature);
  const raw = toRaw(amount);
  const asset = await c('assets').findOne({ splMint: WSOL });
  if (!asset) throw new Error('no balance');
  const toAccount = await accountFor(dest);
  return withAccountLock(from, async (acc) => {
    if ((await rawBalance(acc.account, WSOL)) < raw) throw new Error('not enough');
    const r = await zsa('zsa-transfer', { asset: asset.assetId, amount: raw.toString(), from: acc.account, to: toAccount });
    // two unlinked balance changes: no shared id, no time, no counterparty
    await c('ledger').insertOne({ _id: rid(), account: acc.account, splMint: WSOL, raw: (-raw).toString() });
    await c('ledger').insertOne({ _id: rid(), account: toAccount, splMint: WSOL, raw: raw.toString() });
    return { txid: r.txid };
  });
}

export async function withdraw({ owner, amount, nonce, signature }) {
  const me = new PublicKey(owner).toBase58();
  await checkSigned(me, withdrawMessage(amount, me, nonce), nonce, signature);
  const raw = toRaw(amount);
  const asset = await c('assets').findOne({ splMint: WSOL });
  if (!asset) throw new Error('no balance');
  return withAccountLock(me, async (acc) => {
    if ((await rawBalance(acc.account, WSOL)) < raw) throw new Error('not enough');
    const r = await zsa('zsa-burn', { asset: asset.assetId, amount: raw.toString(), from: acc.account });
    await c('ledger').insertOne({ _id: rid(), account: acc.account, splMint: WSOL, raw: (-raw).toString() });
    queuePayout({ burnTxid: r.txid, splMint: WSOL, amountRaw: raw.toString(), to: me, toHash: await ownerKey(me), native: true }).catch(() => {});
    return { txid: r.txid };
  });
}
