import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import bip39 from 'bip39';
import { config } from '../config.js';
import { createKeyOnce } from './db.js';
import { pauseProducer, resumeProducer } from './producer.js';

// Zebra does not build transactions. ZSA issue, transfer and burn go through QEDIT's
// zcash_tx_tool with Pallas' zsa-* commands, run from its own folder with its own wallet seed.
export const txToolAvailable = () => fs.existsSync(config.TX_TOOL_BIN);
const toolDir = () => path.join(config.DATA_DIR, 'zsa');

let ready = null;
export function prepareTxTool() {
  if (ready) return ready;
  ready = (async () => {
    // the issuer wallet seed is created once and backed up before first use
    const key = await createKeyOnce('zsa-wallet', 'default', async () => ({ kind: 'bip39', mnemonic: bip39.generateMnemonic(256) }));
    fs.mkdirSync(toolDir(), { recursive: true });
    const toml = `[wallet]\nseed_phrase = "${key.mnemonic}"\nminer_seed_phrase = "${key.mnemonic}"\n\n[chain]\nnu5_activation_height = 1\nnu7_activation_height = 1\n`;
    fs.writeFileSync(path.join(toolDir(), 'config.toml'), toml, { mode: 0o600 });
    return true;
  })();
  return ready;
}

let queue = Promise.resolve();
// One command at a time: they share a local wallet database.
export function zsa(cmd, args) {
  const run = () => new Promise((resolve, reject) => {
    if (!txToolAvailable()) return reject(new Error('tx tool binary missing'));
    const flat = Object.entries(args).flatMap(([k, v]) => [`--${k}`, String(v)]);
    const p = spawn(config.TX_TOOL_BIN, [cmd, ...flat], {
      cwd: toolDir(),
      env: { ...process.env, ZCASH_NODE_ADDRESS: '127.0.0.1', ZCASH_NODE_PORT: String(config.NODE_RPC_PORT), ZCASH_NODE_PROTOCOL: 'http', NO_COLOR: '1' },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (code) => {
      const line = out.split('\n').reverse().find((l) => l.startsWith('{'));
      if (code === 0 && line) return resolve(JSON.parse(line));
      reject(new Error(out.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => /panic|Message|error/i.test(l)).slice(-4).join(' ') || `exit ${code}`));
    });
  });
  // one tool run at a time; it sends the transaction and waits for a mined block
  const p = queue.then(() => prepareTxTool()).then(() => { pauseProducer(); return run().finally(resumeProducer); });
  queue = p.catch(() => {});
  return p;
}
