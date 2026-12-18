# Pallas

Pallas is a Zcash fork chain with Zcash Shielded Assets (OrchardZSA) live from height 1, plus a bridge that brings Solana SPL tokens onto the chain as shielded assets.

- Website: https://pallas.cash
- X: https://x.com/pallascash

This repository holds the app (`server.js`): the site, the block explorer, the API, the Solana bridge and the holder vote. The app also supervises a full node (`zebrad`) as a child process.

## Network

| | |
|---|---|
| Network magic | `0x5a,0x53,0x41,0x31` |
| P2P port | 28233 |
| RPC port | 28232 (local only) |
| Genesis hash | `06726a0ec95705caffc4d94ff89283c2087206d3567449a825395b7ab284df73` |
| Upgrades | Overwinter through NU7 active at height 1 |
| Block reward | 3.125, halving every 4,204,800 blocks |
| Max supply | 26,280,000 |

## Run a node (Docker)

```
docker build -f Dockerfile.node -t pallas-node .
docker run -d -p 28233:28233 -v pallas-node-data:/data pallas-node
```

`Dockerfile.node` expects the node binary at `bin/zebrad` (see "Building the binaries"). A running app also serves a ready node bundle at `/pallas.tgz`. Set a seed peer in `node-config/node.toml` (`initial_testnet_peers`, for example `seed.pallas.cash:28233`). To mine, set `miner_address` and `internal_miner = true` there. More in [NODE.md](NODE.md).

## Run the app

Requirements: Node.js 22+, MongoDB, and the two binaries in `bin/` (`zebrad`, `zcash_tx_tool`).

```
npm install
cp .env.example .env   # fill in the values
npm start
```

Or with Docker, using the main `Dockerfile` (mount a volume at `/data/chain` for chain data):

```
docker build -t pallas .
docker run -d -p 3000:3000 -p 28233:28233 -v pallas-data:/data/chain --env-file .env pallas
```

On first boot the app creates its keys (coinbase, faucet, node identity, bridge wallet) and stores them in MongoDB before using them. The logs print the coinbase and faucet addresses and how much SOL the bridge wallet needs.

## Environment variables

Required:

| Name | Purpose |
|---|---|
| `MONGO_URL` | MongoDB connection string |
| `HELIUS_API_KEY` | Solana RPC key used by the bridge (or set `SOLANA_RPC` instead) |
| `TOKEN_CA` | Solana mint of the $PALLAS token, shown on the site and used for holder votes |

Optional (defaults in `config.js`):

| Name | Default |
|---|---|
| `PUBLIC_PEER` | empty; the `host:port` shown on the node page as the seed peer |
| `SOLANA_RPC` | Helius mainnet when `HELIUS_API_KEY` is set |
| `BRIDGE_SOLANA_KEY` | empty; the app creates and stores a bridge wallet |
| `CHAIN_NAME` / `TICKER` | `Pallas` / `PALLAS` |
| `PORT` | 3000 |
| `DATA_DIR` | `/data/chain` |
| `NODE_BIN` / `TX_TOOL_BIN` | `/app/bin/zebrad` / `/app/bin/zcash_tx_tool` |
| `NODE_P2P_PORT` / `NODE_RPC_PORT` | 28233 / 28232 |
| `NETWORK_MAGIC` | `0x5a,0x53,0x41,0x31` |
| `PEERS` | empty |
| `BURN_CONFIRMATIONS` | 10 |
| `VAULT_POLL_MS` | 60000 |
| `FAUCET_AMOUNT` / `FAUCET_POW_BITS` / `FAUCET_WINDOW_HOURS` | 0.05 / 20 / 24 |
| `MONGO_DB` | `chains` |
| `COLLECTION_PREFIX` | `<chain>_` |

## Bridge

**In.** The user connects Phantom on `/bridge` and signs one Solana transaction: wrap SOL, send it to the vault token account (one per mint, owned by the bridge wallet) with a one time deposit id in a memo. The vault is watched by websocket plus polling at `finalized`. Once final, the chain issues the same amount as a ZSA asset (`spl:<mint>` description) into that wallet's shielded account.

**Private send.** The user signs a plain message in Phantom (`Pallas: send <amount> SOL privately to <wallet>`, with a one time nonce). The app checks the signature and balance and moves the note on chain with an OrchardZSA transfer to the receiver's shielded account.

**Withdraw.** The user signs `Pallas: withdraw <amount> SOL to <wallet>`. The asset is burned on chain (ZIP 226). Once the burn is 10 blocks deep the vault pays plain SOL to the wallet; every payout is simulated first, keyed by the burn txid so it can never pay twice, and retries check earlier signatures first.

**Privacy of the relayer.** Wallets are stored only as an HMAC under a secret held by the operator. Balances are kept as separate entries with no shared id, no timestamp and no counterparty, so nothing ties a sender to a receiver. Payout addresses are deleted once paid, signature nonces expire after 10 minutes, and balance lookups never put an address in a URL.

**Invariant.** Every block, the vault balance on Solana must cover the asset's supply on chain plus withdrawals still being paid. Deposits not yet issued only add to the vault. If the vault ever falls short, that mint pauses.

## Holder vote

`/vote` lets $PALLAS holders vote on which asset bridges in next. A vote is a Phantom-signed message, weighted by the wallet's $PALLAS balance at the time it votes; one vote per wallet, changeable anytime.

## Building the binaries

The binaries are not in this repository.

- `zebrad` is built from the Zcash Foundation Zebra codebase with OrchardZSA support, using QEDIT's fork ([QED-it/zebra](https://github.com/QED-it/zebra), branch `zsa1`). Apply `patches/zebra-zsa1-pallas.patch`, then:
  ```
  cargo build --release --features internal-miner -p zebrad
  ```
  The patch also adds `zebra-chain/examples/mine_genesis.rs`, used to mine the genesis block in `node-config/genesis.hex`.
- `zcash_tx_tool` is built from [QED-it/zcash_tx_tool](https://github.com/QED-it/zcash_tx_tool). Apply `patches/zcash_tx_tool-pallas.patch` (adds the `zsa-*` issue, transfer, burn and balance commands used by the bridge), then `cargo build --release`.

Copy both binaries into `bin/`.

## License

MIT, see [LICENSE](LICENSE).
