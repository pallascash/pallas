import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { rpc } from './rpc.js';

export const GENESIS_HASH = '06726a0ec95705caffc4d94ff89283c2087206d3567449a825395b7ab284df73';
const GENESIS_HEX = () => fs.readFileSync(new URL('../node-config/genesis.hex', import.meta.url), 'utf8').replace(/\s+/g, '');

// Custom networks start empty: submit the genesis block once the node's RPC answers.
async function ensureGenesis() {
  for (let i = 0; i < 60; i++) {
    try {
      const n = await rpc('getblockcount');
      if (n >= 0) return;
    } catch (e) {
      if (/empty|not found|No blocks|state/i.test(e.message) || /fetch failed|ECONNREFUSED/.test(e.message) === false) {
        try { const r = await rpc('submitblock', [GENESIS_HEX()]); console.log('[node] genesis submitted', r ?? 'ok'); return; } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// Writes the fork's network config and keeps zebrad running.
export function nodeToml({ minerAddress }) {
  const magic = config.NETWORK_MAGIC.split(',').map((x) => Number(x.trim()));
  const peers = config.PEERS ? config.PEERS.split(',').map((p) => `"${p.trim()}"`).join(', ') : '';
  return `[mining]
miner_address = "${minerAddress}"
internal_miner = true

[network]
network = "Testnet"
listen_addr = "0.0.0.0:${config.NODE_P2P_PORT}"
initial_testnet_peers = [${peers}]

[network.testnet_parameters]
network_name = "${config.CHAIN_NAME}"
network_magic = [${magic.join(', ')}]
genesis_hash = "06726a0ec95705caffc4d94ff89283c2087206d3567449a825395b7ab284df73"
extend_funding_stream_addresses_as_required = true
lockbox_disbursements = []
pre_blossom_halving_interval = ${config.HALVING_INTERVAL}

[network.testnet_parameters.activation_heights]
BeforeOverwinter = 1
Overwinter = 1
Sapling = 1
Blossom = 1
Heartwood = 1
Canopy = 1
NU5 = 1
NU6 = 1
"NU6.1" = 1
"NU6.2" = 1
NU7 = 1

[state]
cache_dir = "${path.join(config.DATA_DIR, 'state')}"
ephemeral = false

[mempool]
debug_enable_at_height = 0

[rpc]
listen_addr = "127.0.0.1:${config.NODE_RPC_PORT}"
enable_cookie_auth = false
parallel_cpu_threads = 1
`;
}

let child = null;
let stopping = false;
let restarts = 0;
const logTail = [];
export const nodeState = { running: false, startedAt: null, restarts: 0, binary: false };

export function startNode({ minerAddress }) {
  nodeState.binary = fs.existsSync(config.NODE_BIN);
  if (!nodeState.binary) {
    console.log(`[node] binary not found at ${config.NODE_BIN}, node not started`);
    return;
  }
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  // chain data belongs to one genesis; on a new genesis start the chain data fresh (keys never live here)
  const marker = path.join(config.DATA_DIR, 'genesis');
  const prev = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : null;
  if (prev !== GENESIS_HASH) {
    fs.rmSync(path.join(config.DATA_DIR, 'state'), { recursive: true, force: true });
    fs.writeFileSync(marker, GENESIS_HASH);
    console.log(`[node] chain data started fresh for genesis ${GENESIS_HASH.slice(0, 12)}`);
  }
  const cfgPath = path.join(config.DATA_DIR, 'node.toml');
  fs.writeFileSync(cfgPath, nodeToml({ minerAddress }));

  const run = () => {
    child = spawn(config.NODE_BIN, ['-c', cfgPath, 'start'], { stdio: ['ignore', 'pipe', 'pipe'] });
    nodeState.running = true;
    nodeState.startedAt = new Date();
    const pipe = (buf) => {
      for (const line of buf.toString().split('\n')) {
        if (!line.trim()) continue;
        logTail.push(line);
        if (logTail.length > 500) logTail.shift();
        console.log(`[node] ${line}`);
      }
    };
    child.stdout.on('data', pipe);
    child.stderr.on('data', pipe);
    child.on('exit', (code) => {
      nodeState.running = false;
      if (stopping) return;
      restarts++;
      nodeState.restarts = restarts;
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(restarts, 5));
      console.log(`[node] exited with ${code}, restarting in ${wait / 1000}s`);
      setTimeout(run, wait);
    });
  };
  run();
  setTimeout(() => ensureGenesis().catch(() => {}), 3000);
  const stop = () => { stopping = true; child?.kill('SIGTERM'); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

export const nodeLogs = () => logTail.slice(-200);
