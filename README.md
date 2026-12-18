# Pallas

Pallas is a Zcash fork chain with Zcash Shielded Assets (OrchardZSA) live from height 1, plus a bridge that brings Solana SPL tokens onto the chain as shielded assets.

- Website: https://pallas.cash
- X: https://x.com/pallascash

This repository holds the app (`server.js`): the site, the block explorer, the API, the Solana bridge and the faucet. The app also supervises a full node (`zebrad`) as a child process.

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

In: `POST /api/bridge/deposit` returns the vault token account (one per mint, owned by the bridge wallet) and a one time memo. The vault is watched by websocket plus polling at `finalized`. The first deposit of a mint creates its ZSA asset (`spl:<mint>` description, with a fresh issuance key stored first).

Out: burn on chain with an OP_RETURN output `BRG1 + 32 byte Solana pubkey` in the same transaction. The payout is sent once the burn is 10 blocks deep, with a unique index on the burn txid; every payout is simulated, and retries use a fresh blockhash and check earlier signatures first.

Invariant every block: `getassetstate` supply equals the vault balance, otherwise that mint pauses.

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
