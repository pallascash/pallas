document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  navigator.clipboard.writeText(b.dataset.copy).then(() => { const t = b.textContent; b.textContent = 'Copied'; setTimeout(() => (b.textContent = t), 1200); });
});

const form = document.getElementById('bridge-form');
if (form) {
  const out = document.getElementById('bridge-out');
  const balEl = document.getElementById('b-bal');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const fmtRaw = (raw, d) => { const n = Number(raw) / 10 ** d; return n.toLocaleString(undefined, { maximumFractionDigits: 6 }); };
  let owner = null;
  const loadWeb3 = () => new Promise((ok, no) => { if (window.solanaWeb3) return ok(window.solanaWeb3); const s = document.createElement('script'); s.src = '/js/web3.js'; s.onload = () => ok(window.solanaWeb3); s.onerror = no; document.head.appendChild(s); });
  const provider = () => window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  async function showBalance() {
    if (!owner) return;
    const b = await (await fetch('/api/bridge/balance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner }) })).json();
    const rows = (b.balances || []).map((x) => `<div>Shielded <b>${fmtRaw(x.raw, x.decimals)} ${x.splMint.startsWith('So111') ? 'SOL' : esc(x.splMint.slice(0, 6))}</b></div>`).join('');
    const pend = (b.pending || []).map((x) => `<div>Shielding ${fmtRaw(x.amountRaw, x.decimals)} SOL, safe in the vault</div>`).join('');
    const outs = (b.withdrawals || []).map((x) => `<div>Withdrawing ${fmtRaw(x.amountRaw, 9)} SOL, arrives after 10 blocks</div>`).join('');
    balEl.innerHTML = rows + pend + outs;
    document.getElementById('b-moves').hidden = !(b.balances || []).length;
  }
  const b64 = (u8) => { let s = ''; u8.forEach((x) => (s += String.fromCharCode(x))); return btoa(s); };
  async function signed(message) {
    const r = await provider().signMessage(new TextEncoder().encode(message), 'utf8');
    return b64(r.signature || r);
  }
  async function move(kind) {
    out.textContent = '';
    try {
      const nonce = Date.now();
      let body, msg;
      if (kind === 'send') {
        const to = document.getElementById('s-to').value.trim(), amount = document.getElementById('s-amt').value.trim();
        if (!to || !(Number(amount) > 0)) { out.textContent = 'Add an address and an amount'; return; }
        msg = `Pallas: send ${amount} SOL privately to ${to}\nnonce ${nonce}`;
        body = { owner, to, amount, nonce };
      } else {
        const amount = document.getElementById('w-amt').value.trim();
        if (!(Number(amount) > 0)) { out.textContent = 'Add an amount'; return; }
        msg = `Pallas: withdraw ${amount} SOL to ${owner}\nnonce ${nonce}`;
        body = { owner, amount, nonce };
      }
      out.textContent = 'Approve in Phantom';
      body.signature = await signed(msg);
      out.textContent = kind === 'send' ? 'Sending privately, confirming in the next block' : 'Withdrawing, confirming in the next block';
      const r = await fetch('/api/bridge/' + kind, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) { out.textContent = j.error; return; }
      out.innerHTML = (kind === 'send' ? 'Sent privately ' : 'Withdrawal on its way ') + `<a class="mono" href="/explorer/tx/${esc(j.txid)}">${esc(j.txid.slice(0, 16))}…</a>`;
      showBalance();
    } catch (err) { out.textContent = /reject|cancel|denied/i.test(String(err?.message || err)) ? 'Cancelled in Phantom' : 'The network is busy confirming blocks. Try again in a minute.'; }
  }
  document.getElementById('s-go').addEventListener('click', () => move('send'));
  document.getElementById('w-go').addEventListener('click', () => move('withdraw'));
  document.getElementById('b-connect').addEventListener('click', async () => {
    const p = provider();
    if (!p) { location.href = 'https://phantom.app/ul/browse/' + encodeURIComponent(location.href) + '?ref=' + encodeURIComponent(location.origin); return; }
    const r = await p.connect();
    owner = r.publicKey.toString();
    document.getElementById('b-connect').hidden = true;
    document.getElementById('b-in').hidden = false;
    document.getElementById('b-who').textContent = owner.slice(0, 4) + '…' + owner.slice(-4);
    showBalance(); setInterval(showBalance, 8000);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    out.textContent = '';
    try {
      const W = await loadWeb3();
      const amount = new FormData(form).get('amount');
      const r = await fetch('/api/bridge/deposit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner, amount }) });
      const j = await r.json();
      if (!r.ok) { out.textContent = 'The bridge is syncing with the network. Try again in a minute.'; return; }
      const { PublicKey, Transaction, TransactionInstruction, SystemProgram } = W;
      const me = new PublicKey(owner), mint = new PublicKey('So11111111111111111111111111111111111111112');
      const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), ATAP = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
      const MEMO = new PublicKey('Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH');
      const ata = PublicKey.findProgramAddressSync([me.toBuffer(), TOKEN.toBuffer(), mint.toBuffer()], ATAP)[0];
      const vault = new PublicKey(j.vault);
      const raw = BigInt(j.amountRaw);
      const u64 = (n) => { const b = new Uint8Array(8); let v = n; for (let i = 0; i < 8; i++) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
      const ixs = [
        new TransactionInstruction({ programId: ATAP, keys: [{ pubkey: me, isSigner: true, isWritable: true }, { pubkey: ata, isSigner: false, isWritable: true }, { pubkey: me, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: TOKEN, isSigner: false, isWritable: false }], data: new Uint8Array([1]) }),
        SystemProgram.transfer({ fromPubkey: me, toPubkey: ata, lamports: raw }),
        new TransactionInstruction({ programId: TOKEN, keys: [{ pubkey: ata, isSigner: false, isWritable: true }], data: new Uint8Array([17]) }),
        new TransactionInstruction({ programId: TOKEN, keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: vault, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: new Uint8Array([12, ...u64(raw), 9]) }),
        new TransactionInstruction({ programId: TOKEN, keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: me, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: new Uint8Array([9]) }),
        new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: me, isSigner: true, isWritable: false }], data: new TextEncoder().encode(j.memo) }),
      ];
      const bh = await (await fetch('/api/bridge/blockhash')).json();
      const tx = new Transaction({ feePayer: me, recentBlockhash: bh.blockhash }).add(...ixs);
      out.textContent = 'Approve in Phantom';
      const { signature } = await provider().signAndSendTransaction(tx);
      out.innerHTML = `Sent <a class="mono" href="https://solscan.io/tx/${esc(signature)}" target="_blank" rel="noopener">${esc(signature.slice(0, 16))}…</a><div id="dep-status">Your SOL is in the vault. It turns shielded as soon as Solana finalizes it and the next block confirms it.</div>`;
      const st = document.getElementById('dep-status');
      const poll = async () => {
        const s = await (await fetch(`/api/bridge/deposit/${j.depositId}`)).json();
        if (s.status === 'issued') { st.innerHTML = `Arrived shielded <a class="mono" href="/explorer/tx/${esc(s.issueTxid)}">${esc(s.issueTxid.slice(0, 16))}…</a>`; showBalance(); return; }
        setTimeout(poll, 6000);
      };
      poll();
    } catch (err) { out.textContent = /reject|cancel|denied/i.test(String(err?.message || err)) ? 'Cancelled in Phantom' : 'The bridge is syncing with the network. Try again in a minute.'; }
  });
}

const vform = document.getElementById('vote-form');
if (vform) {
  const out = document.getElementById('vote-out');
  const prov = () => window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  const b64 = (u8) => { let s = ''; u8.forEach((x) => (s += String.fromCharCode(x))); return btoa(s); };
  vform.querySelectorAll('.v-opt').forEach((b) => b.addEventListener('click', async () => {
    const p = prov();
    if (!p) { location.href = 'https://phantom.app/ul/browse/' + encodeURIComponent(location.href) + '?ref=' + encodeURIComponent(location.origin); return; }
    try {
      const owner = (await p.connect()).publicKey.toString();
      const option = b.dataset.opt, nonce = Date.now();
      out.textContent = 'Approve in Phantom';
      const sig = await p.signMessage(new TextEncoder().encode(`Pallas vote: next-asset-1 ${option}\nnonce ${nonce}`), 'utf8');
      const r = await fetch('/api/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner, option, nonce, signature: b64(sig.signature || sig) }) });
      const j = await r.json();
      if (!r.ok) { out.textContent = j.error; return; }
      out.textContent = 'Vote counted for ' + option;
      setTimeout(() => location.reload(), 1200);
    } catch (e) { out.textContent = /reject|cancel|denied/i.test(String(e?.message || e)) ? 'Cancelled in Phantom' : 'The network is busy. Try again in a minute.'; }
  }));
}
