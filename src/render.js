import { config } from '../config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
export { esc };

const fmt = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
const ago = (t) => {
  if (!t) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - t));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
};
const short = (h, n = 8) => (h && h.length > n * 2 ? `${h.slice(0, n)}…${h.slice(-n)}` : h);
const units = (raw, d = 0) => fmt(Number(BigInt(raw || 0)) / 10 ** (d || 0), Math.min(d || 0, 6));
const solscan = (kind, v) => `https://solscan.io/${kind}/${v}`;

function tokenBlock() {
  if (!config.TOKEN_CA) return '';
  const ca = esc(config.TOKEN_CA);
  return `<div class="ca"><a class="ca-addr" href="${solscan('token', ca)}" target="_blank" rel="noopener">${ca}</a><button class="ghost" data-copy="${ca}">Copy</button><a class="btn" href="https://raydium.io/launchpad/token/?mint=${ca}" target="_blank" rel="noopener">Buy $${esc(config.TICKER)}</a></div>`;
}

function nav(flags) {
  const links = [
    ['/explorer', 'Explorer'],
    flags.bridgeReady && ['/bridge', 'Bridge'],
    flags.walletReady && ['/wallet', 'Wallet'],
    ['/vote', 'Vote'],
    ['/node', 'Node'],
  ].filter(Boolean);
  const cta = config.TOKEN_CA
    ? `<a class="out" href="https://raydium.io/launchpad/token/?mint=${esc(config.TOKEN_CA)}" target="_blank" rel="noopener">Buy $${esc(config.TICKER)}</a>`
    : `<a class="out" href="/node">Run a node</a>`;
  return `<header class="top"><a class="brand" href="/">${esc(config.CHAIN_NAME)}</a><nav>${links.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav>${cta}</header>`;
}

export function layout({ title, body, flags, scene = 'page' }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title ? `${title} · ${config.CHAIN_NAME}` : config.CHAIN_NAME)}</title>
<meta name="description" content="${esc(config.CHAIN_NAME)} is a Zcash chain with shielded assets live. Bring any Solana token in and it moves privately.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500&family=Inter:ital,wght@0,300;0,400;0,500;0,600;1,300&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="icon" type="image/png" href="/favicon.png"><link rel="stylesheet" href="/app.css"></head>
<body class="scene-${scene}"><canvas id="gl" aria-hidden="true"></canvas><div class="grain"></div>
${nav(flags)}<main>${body}</main>
<footer><span>${esc(config.CHAIN_NAME)}</span><nav><a href="/explorer">Explorer</a><a href="/node">Run a node</a><a href="/${esc(config.SLUG)}.tgz">Node bundle</a></nav></footer>
<script src="/bust.js" defer></script><script src="/scene.js" defer></script><script src="/ui.js" defer></script></body></html>`;
}

function statsRow(s) {
  const items = [
    s.height > 0 && ['Block height', fmt(s.height, 0), '/explorer'],
    s.lastBlockTime > 0 && ['Last block', ago(s.lastBlockTime), null],
    s.supply > 0 && [`${config.TICKER} mined`, fmt(s.supply, s.supply < 10 ? 4 : 0), null],
    s.assetsIssued > 0 && ['Shielded assets', fmt(s.assetsIssued, 0), '/explorer#assets'],
    s.bridgedDeposits > 0 && ['Bridge deposits', fmt(s.bridgedDeposits, 0), '/explorer#assets'],
  ].filter(Boolean);
  if (!items.length) return '';
  return `<dl class="stats">${items.map(([k, v, h]) => `<div>${h ? `<a href="${h}">` : ''}<dt>${k}</dt><dd>${v}</dd>${h ? '</a>' : ''}</div>`).join('')}</dl>`;
}

function markers(s) {
  const m = [
    s.height > 0 && ['Block height', fmt(s.height, 0), 'm1'],
    s.lastBlockTime > 0 && ['Last block', ago(s.lastBlockTime), 'm2'],
    s.supply > 0 && [`${config.TICKER} mined`, fmt(s.supply, 0), 'm3'],
    s.assetsIssued > 0 && ['Shielded assets', fmt(s.assetsIssued, 0), 'm4'],
    s.bridgedDeposits > 0 && ['Bridged in', fmt(s.bridgedDeposits, 0), 'm5'],
  ].filter(Boolean);
  return m.map(([k, v, c]) => `<div class="mk ${c}"><i></i><b>${v}</b><span>${k}</span></div>`).join('');
}

function bridgeWidget(flags) {
  if (!flags.bridgeReady) return '';
  return `<form class="widget" id="bridge-form" autocomplete="off">
<div class="w-head"><span>Bring SOL in</span><span class="w-sub">It arrives shielded</span></div>
<button class="btn" type="button" id="b-connect">Connect Phantom</button>
<div id="b-in" hidden><div class="w-sub mono" id="b-who"></div>
<label>Amount in SOL<input name="amount" type="number" min="0.001" step="any" placeholder="0.1" required></label>
<button class="btn" type="submit">Bring it in</button>
<div class="w-out" id="b-bal"></div>
<div id="b-moves" class="b-moves" hidden>
<label>Send privately to<input id="s-to" placeholder="Solana wallet address" spellcheck="false"></label>
<label>Amount in SOL<input id="s-amt" type="number" min="0" step="any" placeholder="0.05"></label>
<button class="btn ghost" type="button" id="s-go">Send privately</button>
<label>Withdraw to your wallet, SOL<input id="w-amt" type="number" min="0" step="any" placeholder="0.05"></label>
<button class="btn ghost" type="button" id="w-go">Withdraw</button>
</div></div>
<div class="w-out" id="bridge-out"></div></form>`;
}

export function homePage(s, flags) {
  const body = `
<section class="hero" data-scene="0" data-off="0">
<h1 class="h-title">Private<br>that lasts.</h1>
<div class="mk m1"><i></i><b>Halo 2</b><span>Orchard proofs</span></div>
<div class="mk m2"><i></i><b>OrchardZSA</b><span>ZIP 226 and 227 from block one</span></div>
<div class="mk m3"><i></i><b>${config.TARGET_BLOCK_SECONDS}s</b><span>Block target</span></div>
<div class="h-foot"><p>A Zcash fork running shielded assets<br>ahead of mainnet. SPL tokens bridge<br>in as shielded assets</p>${tokenBlock()}${statsRow(s)}</div>
<h2 class="h-big">Shielded<br>to endure</h2></section>
<section class="beat" data-scene="1"><h2>Mined with<br>Equihash</h2><p>Zcash consensus in Rust with Equihash proof of work and a 5 second block target. Own network magic, own mined genesis, Overwinter through NU7 active at height one.</p>
<div class="mk b1"><i></i><b>${config.TARGET_BLOCK_SECONDS}s</b><span>Target block time</span></div><div class="mk b2"><i></i><b>${config.NODE_P2P_PORT}</b><span>Peer port</span></div></section>
<section class="beat right" data-scene="2"><h2>Notes<br>go dark</h2><p>Halo 2 proofs over the Pallas and Vesta curves. OrchardZSA issues, transfers and burns custom assets inside one shielded pool. Transfers reveal neither amounts nor parties.</p>
<div class="mk b3"><i></i><b>ZIP 227</b><span>Issue</span></div><div class="mk b4"><i></i><b>ZIP 226</b><span>Burn</span></div></section>
<section class="beat" data-scene="3"><h2>Solana coins<br>cross over</h2><p>SPL in, ZSA out. One vault per mint, finalized deposits, one time memos. Burns pay out after ${config.BURN_CONFIRMATIONS} confirmations and supply is checked against the vault.</p>${bridgeWidget(flags)}
<div class="mk b1"><i></i><b>${config.BURN_CONFIRMATIONS}</b><span>Blocks before payout</span></div><div class="mk b2"><i></i><b>1:1</b><span>Vault to supply</span></div></section>
<section class="beat right" data-scene="4"><h2>Every burn<br>is public</h2><p>Issued minus burned is checked against the Solana vault, so every shielded unit is backed one to one.</p></section>
<section class="beat end" data-scene="5" data-dim=".16"><h2>Run the chain<br>yourself</h2><p>Pull the node bundle, build with Docker, sync from genesis and follow the tip.</p><p><a class="btn" href="/node">Run a node</a></p></section>`;
  return layout({ title: '', body, flags, scene: 'home' });
}

export function explorerPage(s, blocks, assets, flags) {
  const rows = blocks.map((b) => `<tr><td><a href="/explorer/block/${b.height}">${fmt(b.height, 0)}</a></td><td class="mono"><a href="/explorer/block/${esc(b.hash)}">${esc(short(b.hash, 10))}</a></td><td>${b.txCount}</td><td>${ago(b.time)}</td></tr>`).join('');
  const arows = assets.map((a) => `<tr><td class="mono"><a href="/explorer/asset/${esc(a.splMint)}">${esc(short(a.splMint, 6))}</a></td><td class="mono"><a href="${solscan('token', esc(a.splMint))}" target="_blank" rel="noopener">Solscan</a></td><td>${units(a.issuedRaw, a.decimals)}</td><td>${units(a.burnedRaw, a.decimals)}</td></tr>`).join('');
  const body = `<section class="page"><h1>Explorer<em>only what the chain makes public</em></h1>${statsRow(s)}
<form class="search" action="/explorer/find"><input name="q" placeholder="Block height, block hash or transaction id" spellcheck="false"><button class="ghost">Find</button></form>
${rows ? `<h3>Latest blocks</h3><table><thead><tr><th>Height</th><th>Hash</th><th>Txs</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
${arows ? `<h3 id="assets">Shielded assets</h3><table><thead><tr><th>SPL mint</th><th></th><th>Issued</th><th>Burned</th></tr></thead><tbody>${arows}</tbody></table>` : ''}</section>`;
  return layout({ title: 'Explorer', body, flags });
}

export function blockPage(b, flags) {
  const body = `<section class="page"><h1>Block ${fmt(b.height, 0)}<em class="mono">${esc(b.hash)}</em></h1>
<dl class="kv"><dt>Time</dt><dd>${new Date(b.time * 1000).toUTCString()}</dd><dt>Size</dt><dd>${fmt(b.size, 0)} bytes</dd>
${b.previous ? `<dt>Previous</dt><dd class="mono"><a href="/explorer/block/${esc(b.previous)}">${esc(short(b.previous, 12))}</a></dd>` : ''}
${b.next ? `<dt>Next</dt><dd class="mono"><a href="/explorer/block/${esc(b.next)}">${esc(short(b.next, 12))}</a></dd>` : ''}</dl>
<h3>Transactions</h3><ul class="txs">${b.tx.map((t) => `<li class="mono"><a href="/explorer/tx/${esc(t)}">${esc(t)}</a></li>`).join('')}</ul></section>`;
  return layout({ title: `Block ${b.height}`, body, flags });
}

export function txPage(t, flags) {
  const outs = t.transparentOut.filter((o) => o.address || o.value).map((o) => `<li><span class="mono">${esc(o.address || 'data')}</span> ${o.value ? fmt(o.value, 8) + ' ' + esc(config.TICKER) : ''}</li>`).join('');

  const body = `<section class="page"><h1>Transaction<em class="mono">${esc(t.txid)}</em></h1>
<dl class="kv"><dt>Block</dt><dd><a href="/explorer/block/${t.height}">${fmt(t.height, 0)}</a></dd><dt>Version</dt><dd>v${t.version}</dd>
${t.shieldedActions ? `<dt>Shielded actions</dt><dd>${t.shieldedActions}, amounts and parties sealed</dd>` : ''}
${t.issuance ? `<dt>Asset issuance</dt><dd>Issues a shielded asset</dd>` : ''}${t.burn ? `<dt>Asset burn</dt><dd>Burns a shielded asset</dd>` : ''}</dl>
${outs ? `<h3>Public outputs</h3><ul class="txs">${outs}</ul>` : ''}</section>`;
  return layout({ title: 'Transaction', body, flags });
}

export function assetPage(a, flags) {
  const body = `<section class="page"><h1>Shielded asset<em class="mono">${esc(a.splMint)}</em></h1>
<dl class="kv"><dt>Solana mint</dt><dd class="mono"><a href="${solscan('token', esc(a.splMint))}" target="_blank" rel="noopener">${esc(a.splMint)}</a></dd>
${a.assetId ? `<dt>Asset id</dt><dd class="mono">${esc(a.assetId)}</dd>` : ''}<dt>Issued</dt><dd>${units(a.issuedRaw, a.decimals)}</dd><dt>Burned</dt><dd>${units(a.burnedRaw, a.decimals)}</dd></dl></section>`;
  return layout({ title: 'Asset', body, flags });
}

export function nodePage(flags, peer) {
  const slug = esc(config.SLUG);
  const body = `<section class="page narrow"><h1>Run a node<em>sync from the first block in minutes</em></h1>
<p><a class="btn" href="/${slug}.tgz">Download the node bundle</a></p>
<ol class="steps"><li>Unpack it<pre>tar xzf ${slug}.tgz && cd ${slug}</pre></li>
<li>Build the image<pre>docker build -f Dockerfile.node -t ${slug}-node .</pre></li>
<li>Start it<pre>docker run -d -p ${config.NODE_P2P_PORT}:${config.NODE_P2P_PORT} -v ${slug}-data:/data ${slug}-node</pre></li></ol>
${peer ? `<p>Seed peer <span class="mono">${esc(peer)}</span></p>` : ''}
<p>Your node finds the network, downloads every block and follows the tip from then on.</p></section>`;
  return layout({ title: 'Run a node', body, flags });
}

export function bridgePage(flags) {
  const body = `<section class="page split"><div><h1>Bridge<em>Solana in, shielded out</em></h1><p>Connect Phantom and bring SOL in. It lands on ${esc(config.CHAIN_NAME)} shielded, and only your wallet can move it. Send it privately to any Solana wallet, or withdraw it back whenever you want.</p></div>${bridgeWidget(flags)}</section>`;
  return layout({ title: 'Bridge', body, flags });
}

export function votePage(r, flags) {
  const fmtN = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const rows = r.tally.map((t) => { const pct = r.total ? Math.round((t.weight / r.total) * 100) : 0; return `<button type="button" class="v-opt" data-opt="${esc(t.option)}"><span class="v-bar" style="width:${pct}%"></span><b>${esc(t.option)}</b>${r.total ? `<span class="mono">${pct}%</span>` : ''}</button>`; }).join('');
  const meta = r.voters ? `<div class="w-sub">${fmtN(r.voters)} holders, ${fmtN(r.total)} $${esc(config.TICKER)} voted</div>` : '';
  const body = `<section class="page split"><div><h1>Vote<em>holders steer Pallas</em></h1><p>Every $${esc(config.TICKER)} holder gets a say. Connect Phantom, pick the asset you want bridged in next and sign. Your vote counts with the $${esc(config.TICKER)} you hold, and you can change it anytime.</p></div>
<form class="widget" id="vote-form" autocomplete="off"><div class="w-head"><span>${esc(r.title)}</span></div>${meta}<div class="v-list">${rows}</div><div class="w-out" id="vote-out"></div></form></section>`;
  return layout({ title: 'Vote', body, flags });
}

export function walletPage(flags) {
  const body = `<section class="page"><div id="wallet-root"></div></section><script type="module" src="/wasm/wallet.js"></script>`;
  return layout({ title: 'Wallet', body, flags });
}

export function notFoundPage(flags) {
  return layout({ title: 'Not found', body: `<section class="page narrow"><h1>Not here<em>nothing at this address</em></h1><p><a class="btn" href="/explorer">Explorer</a></p></section>`, flags });
}
