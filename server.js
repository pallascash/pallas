import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { connect, isReady, c, rawDb } from './src/db.js';
import { ensureBootKeys } from './src/keys.js';
import { startNode, nodeState, nodeLogs } from './src/node.js';
import { stats, startStatsLoop, recentBlocks, getBlock, getTx, listAssets } from './src/chain.js';
import { bridge, initBridge, startBridgeLoops, createDeposit, depositStatus, accountFor, balanceOf, privateSend, withdraw, scrubStoredWallets } from './src/bridge.js';
import { startSelftest, selftestState } from './src/selftest.js';
import { sendBundle } from './src/bundle.js';
import { startProducer } from './src/producer.js';
import * as V from './src/render.js';
import { castVote, results as voteResults } from './src/vote.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: [], index: false }));

const flags = () => ({
  bridgeReady: bridge.enabled,
  walletReady: fs.existsSync(path.join(ROOT, 'public/wasm/wallet_bg.wasm')),
});
const html = (res, s) => res.type('html').send(s);
const fail = (res, e, code = 400) => res.status(code).json({ error: String(e.message || e) });

app.get('/api/health', (req, res) => res.json({
  ok: true, db: isReady(), node: { running: nodeState.running, restarts: nodeState.restarts }, height: stats.height, bridge: bridge.enabled,
}));
app.get('/api/stats', (req, res) => res.json(stats));
app.get('/api/blocks', async (req, res) => res.json(await recentBlocks(Math.min(50, Number(req.query.n) || 12))));
app.get('/api/block/:id', async (req, res) => { try { res.json(await getBlock(req.params.id)); } catch (e) { fail(res, e, 404); } });
app.get('/api/tx/:txid', async (req, res) => { try { res.json(await getTx(req.params.txid)); } catch (e) { fail(res, e, 404); } });
app.get('/api/assets', async (req, res) => res.json(await listAssets()));

app.post('/api/bridge/deposit', async (req, res) => {
  try {
    const b = req.body || {};
    if (b.owner) {
      const account = await accountFor(b.owner);
      return res.json(await createDeposit({ mint: b.mint || 'So11111111111111111111111111111111111111112', amount: b.amount, account }));
    }
    res.json(await createDeposit(b));
  } catch (e) { fail(res, e); }
});
const userError = (e) => ({ 'not enough': 'Not enough shielded SOL', 'bad amount': 'Check the amount', 'same wallet': 'That is your own wallet', busy: 'Your last move is still confirming', expired: 'Signature expired, try again', used: 'Signature expired, try again', 'bad signature': 'Phantom signature did not match', 'no balance': 'Not enough shielded SOL' }[e.message] || (/public key|base58|Non-base58/i.test(e.message) ? 'Check the wallet address' : 'The network is busy confirming blocks. Try again in a minute.'));
app.post('/api/bridge/send', async (req, res) => { try { res.json(await privateSend(req.body || {})); } catch (e) { console.log('[bridge] send', e.message); res.status(400).json({ error: userError(e) }); } });
app.post('/api/bridge/withdraw', async (req, res) => { try { res.json(await withdraw(req.body || {})); } catch (e) { console.log('[bridge] withdraw', e.message); res.status(400).json({ error: userError(e) }); } });
app.get('/vote', async (req, res) => { try { html(res, V.votePage(await voteResults(), flags())); } catch { html(res, V.notFoundPage(flags())); } });
app.get('/api/vote', async (req, res) => { try { res.json(await voteResults()); } catch (e) { fail(res, e); } });
app.post('/api/vote', async (req, res) => { try { res.json(await castVote(req.body || {})); } catch (e) { res.status(400).json({ error: ({ 'no holding': 'Hold $' + config.TICKER + ' in this wallet to vote', expired: 'Signature expired, try again', 'bad signature': 'Phantom signature did not match', 'bad option': 'Pick an option' })[e.message] || 'The network is busy. Try again in a minute.' }); } });
app.get('/api/bridge/blockhash', async (req, res) => { try { res.json(await bridge.conn.getLatestBlockhash('confirmed')); } catch (e) { fail(res, e); } });
app.post('/api/bridge/balance', async (req, res) => { try { res.json(await balanceOf((req.body || {}).owner)); } catch (e) { fail(res, e); } });
app.get('/js/web3.js', (req, res) => res.type('js').sendFile(path.join(ROOT, 'node_modules/@solana/web3.js/lib/index.iife.min.js')));
app.get('/api/bridge/deposit/:id', async (req, res) => { const d = isReady() && (await depositStatus(req.params.id)); d ? res.json(d) : res.status(404).json({ error: 'not found' }); });
app.get('/api/selftest', async (req, res) => res.json(await selftestState()));
app.get('/api/bridge/info', (req, res) => res.json(bridge.enabled ? { vaultOwner: bridge.wallet.publicKey.toBase58(), confirmations: config.BURN_CONFIRMATIONS, burnTag: 'BRG1' } : {}));


// pages
app.get('/', (req, res) => html(res, V.homePage(stats, flags())));
app.get('/explorer', async (req, res) => html(res, V.explorerPage(stats, await recentBlocks(15), await listAssets(), flags())));
app.get('/explorer/find', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (/^\d+$/.test(q)) return res.redirect(`/explorer/block/${q}`);
  if (/^[0-9a-f]{64}$/i.test(q)) return res.redirect(`/explorer/block/${q}`);
  res.redirect('/explorer');
});
app.get('/explorer/block/:id', async (req, res) => { try { html(res, V.blockPage(await getBlock(req.params.id), flags())); } catch { res.redirect(`/explorer/tx/${encodeURIComponent(req.params.id)}`); } });
app.get('/explorer/tx/:id', async (req, res) => { try { html(res, V.txPage(await getTx(req.params.id), flags())); } catch { res.status(404).redirect('/explorer'); } });
app.get('/explorer/asset/:mint', async (req, res) => {
  const a = isReady() && (await c('assets').findOne({ splMint: req.params.mint }));
  a ? html(res, V.assetPage(a, flags())) : res.status(404).type('html').send(V.notFoundPage(flags()));
});
app.get('/node', (req, res) => html(res, V.nodePage(flags(), process.env.PUBLIC_PEER || '')));
app.get('/bridge', (req, res) => (flags().bridgeReady ? html(res, V.bridgePage(flags())) : res.redirect('/')));
app.get('/wallet', (req, res) => (flags().walletReady ? html(res, V.walletPage(flags())) : res.redirect('/')));
app.get(`/${config.SLUG}.tgz`, (req, res) => sendBundle(res, ROOT, config.SLUG));
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
app.use((req, res) => res.status(404).type('html').send(V.notFoundPage(flags())));

async function boot() {
  try { await connect(); } catch (e) { console.log('[db] connect failed:', e.message); }
  let minerAddress = '';
  if (isReady()) {
    const k = await ensureBootKeys();
    minerAddress = k.coinbase.address;
    console.log(`[boot] coinbase address ${minerAddress} (key stored)`);
  }
  if (isReady()) {
    const gh = (await import('./src/node.js')).GENESIS_HASH;
    const meta = await c('meta').findOne({ _id: 'genesis' });
    if (meta && meta.hash !== gh) {
      // chain records of the old genesis are archived; open deposits and vault cursors live on Solana, so they carry over
      for (const col of ['assets', 'deposits', 'payouts']) {
        const docs = await c(col).find({}).toArray();
        if (docs.length) await c(`archive_${meta.hash.slice(0, 8)}_${col}`).insertMany(docs).catch(() => {});
        await c(col).deleteMany(col === 'deposits' ? { status: { $in: ['issued', 'issue_check'] } } : {});
      }
      await c('deposits').updateMany({ status: 'issuing' }, { $set: { status: 'received' } });
      console.log(`[boot] new genesis, settled bridge records of chain ${meta.hash.slice(0, 8)} archived`);
    }
    // bring back open deposits and vault cursors an earlier archive pass removed
    const names = (await rawDb().listCollections({}, { nameOnly: true }).toArray()).map((x) => x.name);
    for (const n of names.filter((x) => x.startsWith(config.COLLECTION_PREFIX + 'archive_'))) {
      const col = n.slice(config.COLLECTION_PREFIX.length);
      if (col.endsWith('_deposits')) for (const d of await c(col).find({ status: { $in: ['awaiting', 'received', 'issuing'] } }).toArray()) {
        await c('deposits').updateOne({ depositId: d.depositId }, { $setOnInsert: { ...d, status: d.status === 'issuing' ? 'received' : d.status } }, { upsert: true }).catch(() => {});
      }
      if (col.endsWith('_vaults')) for (const v of await c(col).find({}).toArray()) {
        await c('vaults').updateOne({ vault: v.vault }, { $setOnInsert: { vault: v.vault, splMint: v.splMint, tokenProgram: v.tokenProgram, lastSig: null, createdAt: v.createdAt } }, { upsert: true }).catch(() => {});
      }
    }
    await c('meta').updateOne({ _id: 'genesis' }, { $set: { hash: gh } }, { upsert: true });
  }
  if (minerAddress) { startNode({ minerAddress }); }
  else console.log('[node] waiting for storage so the coinbase key can be backed up first');
  startStatsLoop();
  if (isReady()) { try { await scrubStoredWallets(); } catch (e) { console.log('[bridge] scrub', e.message); } }
  if (await initBridge()) {
    const lamports = await bridge.conn.getBalance(bridge.wallet.publicKey).catch(() => 0);
    console.log(`[fund] bridge wallet ${bridge.wallet.publicKey.toBase58()} holds ${lamports / 1e9} SOL, send ~0.05 SOL for vault accounts and payout fees`);
    startBridgeLoops(() => stats.height);
  }
  if (bridge.enabled) startSelftest();
  app.listen(config.PORT, () => console.log(`[http] :${config.PORT}`));
}
boot();
export { nodeLogs };
