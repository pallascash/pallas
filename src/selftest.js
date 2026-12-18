// One full bridge round trip on real mainnet SOL, run once by the app itself:
// test wallet wraps SOL into wSOL -> deposits to the vault with a one time memo -> the chain issues
// the shielded asset -> it moves privately between two shielded accounts -> it is burned ->
// the vault pays the wSOL back -> the wSOL account is closed back into SOL.
import bs58 from 'bs58';
import {
  Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction, createTransferCheckedInstruction, createCloseAccountInstruction,
} from '@solana/spl-token';
import { c, createKeyOnce, isReady } from './db.js';
import { bridge, createDeposit, scanNow, queuePayout } from './bridge.js';
import { zsa } from './txtool.js';

import { MEMO_PROGRAM_ID as MEMO } from '@solana/spl-memo';
const TEST_LAMPORTS = 50_000_000; // 0.05 SOL goes through the bridge
const BRIDGE_FEE_TOPUP = 10_000_000; // 0.01 SOL so the bridge wallet can pay its payout fee
const MIN_FUNDING = 0.08 * LAMPORTS_PER_SOL;
const RUN = process.env.SELFTEST_ID || 'run';

let wallet = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function step(name, data) {
  await c('selftest').updateOne({ _id: RUN }, { $set: { stage: name, updatedAt: new Date() }, $push: { steps: { name, ...data, at: new Date() } } }, { upsert: true });
  console.log(`[selftest] ${name} ${JSON.stringify(data)}`);
}

async function send(ixs, signers) {
  const conn = bridge.conn;
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('finalized');
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs);
  tx.sign(...signers);
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) throw new Error(`simulation failed: ${JSON.stringify(sim.value.err)} ${(sim.value.logs || []).slice(-3).join(' | ')}`);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'finalized');
  return sig;
}

export async function selftestState() {
  if (!isReady()) return {};
  const doc = await c('selftest').findOne({ _id: RUN }, { projection: { _id: 0 } });
  return { wallet: wallet?.publicKey.toBase58() || null, ...(doc || {}) };
}

async function run() {
  const conn = bridge.conn;
  const me = wallet.publicKey;
  const doc = (await c('selftest').findOne({ _id: RUN })) || {};
  if (doc.stage === 'done') return true;
  const has = (n) => (doc.steps || []).find((s) => s.name === n);

  const bal = await conn.getBalance(me, 'finalized');
  if (!has('funded')) {
    if (bal < (RUN === 'run' ? MIN_FUNDING : 0.07 * LAMPORTS_PER_SOL)) return false;
    await step('funded', { lamports: bal });
  }
  if (!has('bridge_topup')) {
    const sig = await send([SystemProgram.transfer({ fromPubkey: me, toPubkey: bridge.wallet.publicKey, lamports: BRIDGE_FEE_TOPUP })], [wallet]);
    await step('bridge_topup', { sig });
  }
  let dep = has('deposit_created');
  if (!dep) {
    const d = await createDeposit({ mint: NATIVE_MINT.toBase58(), amount: TEST_LAMPORTS / 1e9, account: 1 });
    await step('deposit_created', { depositId: d.depositId, vault: d.vault });
    dep = { depositId: d.depositId, vault: d.vault };
  }
  const myAta = getAssociatedTokenAddressSync(NATIVE_MINT, me, false, TOKEN_PROGRAM_ID);
  if (!has('deposited')) {
    const vault = new PublicKey(dep.vault);
    const sig = await send([
      createAssociatedTokenAccountIdempotentInstruction(me, myAta, me, NATIVE_MINT, TOKEN_PROGRAM_ID),
      SystemProgram.transfer({ fromPubkey: me, toPubkey: myAta, lamports: TEST_LAMPORTS }),
      createSyncNativeInstruction(myAta, TOKEN_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(me, vault, bridge.wallet.publicKey, NATIVE_MINT, TOKEN_PROGRAM_ID),
      createTransferCheckedInstruction(myAta, NATIVE_MINT, vault, me, BigInt(TEST_LAMPORTS), 9, [], TOKEN_PROGRAM_ID),
      new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(dep.depositId) }),
    ], [wallet]);
    await step('deposited', { sig });
  }
  let issued = has('issued');
  if (!issued) {
    for (let i = 0; i < 60; i++) {
      await scanNow();
      const d = await c('deposits').findOne({ depositId: dep.depositId });
      if (d?.status === 'issued') { issued = { txid: d.issueTxid, asset: d.assetId, raw: d.receivedRaw }; break; }
      await sleep(5000);
    }
    if (!issued) throw new Error('deposit not issued yet');
    await step('issued', issued);
  }
  if (!has('private_transfer')) {
    const r = await zsa('zsa-transfer', { asset: issued.asset, amount: issued.raw, from: 1, to: 2 });
    await step('private_transfer', { txid: r.txid });
  }
  let burned = has('burned');
  if (!burned) {
    const r = await zsa('zsa-burn', { asset: issued.asset, amount: issued.raw, from: 2 });
    burned = { txid: r.txid };
    await step('burned', burned);
  }
  if (!has('paid_out')) {
    let p = await queuePayout({ burnTxid: burned.txid, splMint: NATIVE_MINT.toBase58(), amountRaw: issued.raw, to: me.toBase58() });
    for (let i = 0; i < 60 && p.status !== 'paid'; i++) { await sleep(5000); p = await queuePayout({ burnTxid: burned.txid, splMint: NATIVE_MINT.toBase58(), amountRaw: issued.raw, to: me.toBase58() }); }
    if (p.status !== 'paid') throw new Error(`payout ${p.status}: ${p.lastError || ''}`);
    await step('paid_out', { sig: p.sig });
  }
  if (!has('unwrapped')) {
    const sig = await send([createCloseAccountInstruction(myAta, me, me, [], TOKEN_PROGRAM_ID)], [wallet]);
    await step('unwrapped', { sig });
  }
  const st = await zsa('zsa-balance', { asset: issued.asset, accounts: 3 });
  await step('done', { shieldedBalances: st.balances, solLeft: (await conn.getBalance(me, 'finalized')) / 1e9 });
  return true;
}

export async function startSelftest() {
  const k = await createKeyOnce('selftest-solana', 'default', async () => {
    const n = Keypair.generate();
    return { kind: 'solana', pubkey: n.publicKey.toBase58(), secret: bs58.encode(n.secretKey) };
  });
  wallet = Keypair.fromSecretKey(bs58.decode(k.secret));
  const doc = await c('selftest').findOne({ _id: RUN });
  if (doc?.stage !== 'done') console.log(`[fund] bridge test wallet ${k.pubkey}: send 0.1 to 0.5 SOL and the full round trip runs by itself`);
  const loop = async () => {
    try { if (await run()) return; } catch (e) { console.log('[selftest]', e.message); await c('selftest').updateOne({ _id: RUN }, { $set: { lastError: String(e.message).slice(0, 300) } }, { upsert: true }); }
    setTimeout(loop, 60_000);
  };
  loop();
}
