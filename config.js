// Every value here has a default. Override any of them with an env var of the same name.
const env = process.env;
const num = (k, d) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);
const str = (k, d) => (env[k] !== undefined && env[k] !== '' ? env[k] : d);

const CHAIN_NAME = str('CHAIN_NAME', 'Pallas');
const TICKER = str('TICKER', 'PALLAS');
const slug = CHAIN_NAME.toLowerCase().replace(/[^a-z0-9]/g, '');

export const config = {
  CHAIN_NAME,
  TICKER,
  SLUG: slug,
  PORT: num('PORT', 3000),

  // no defaults (see .env.example)
  MONGO_URL: env.MONGO_URL || '',
  HELIUS_API_KEY: env.HELIUS_API_KEY || '',
  BRIDGE_SOLANA_KEY: env.BRIDGE_SOLANA_KEY || '',
  TOKEN_CA: env.TOKEN_CA || '',

  MONGO_DB: str('MONGO_DB', 'chains'),
  COLLECTION_PREFIX: str('COLLECTION_PREFIX', `${slug}_`),

  // node
  NODE_BIN: str('NODE_BIN', '/app/bin/zebrad'),
  TX_TOOL_BIN: str('TX_TOOL_BIN', '/app/bin/zcash_tx_tool'),
  DATA_DIR: str('DATA_DIR', '/data/chain'),
  NODE_RPC_URL: str('NODE_RPC_URL', 'http://127.0.0.1:28232'),
  NODE_P2P_PORT: num('NODE_P2P_PORT', 28233),
  NODE_RPC_PORT: num('NODE_RPC_PORT', 28232),
  NETWORK_MAGIC: str('NETWORK_MAGIC', '0x5a,0x53,0x41,0x31'),
  TARGET_BLOCK_SECONDS: num('TARGET_BLOCK_SECONDS', 5),
  PEERS: str('PEERS', ''),

  // supply schedule (native coin, base units = 1e-8)
  INITIAL_SUBSIDY: num('INITIAL_SUBSIDY', 3.125),
  HALVING_INTERVAL: num('HALVING_INTERVAL', 4_204_800), // about 8 months at 5 s
  MAX_SUPPLY: num('MAX_SUPPLY', 26_280_000),

  // bridge
  SOLANA_RPC: str('SOLANA_RPC', ''),
  BURN_CONFIRMATIONS: num('BURN_CONFIRMATIONS', 10),
  VAULT_POLL_MS: num('VAULT_POLL_MS', 60_000),

  // faucet
  FAUCET_AMOUNT: num('FAUCET_AMOUNT', 0.05),
  FAUCET_POW_BITS: num('FAUCET_POW_BITS', 20),
  FAUCET_WINDOW_HOURS: num('FAUCET_WINDOW_HOURS', 24),

  STATS_POLL_MS: num('STATS_POLL_MS', 5_000),
};

export function solanaRpcUrl() {
  if (config.SOLANA_RPC) return config.SOLANA_RPC;
  if (config.HELIUS_API_KEY) return `https://mainnet.helius-rpc.com/?api-key=${config.HELIUS_API_KEY}`;
  return '';
}

export function subsidyAt(height) {
  const halvings = Math.floor(height / config.HALVING_INTERVAL);
  if (halvings >= 64) return 0;
  return config.INITIAL_SUBSIDY / 2 ** halvings;
}

export function supplyAt(height) {
  let total = 0, h = 0;
  while (h < height) {
    const end = Math.min(height, (Math.floor(h / config.HALVING_INTERVAL) + 1) * config.HALVING_INTERVAL);
    total += (end - h) * subsidyAt(h);
    h = end;
  }
  return Math.min(total, config.MAX_SUPPLY);
}
