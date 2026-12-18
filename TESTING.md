# Testing

## Chain
Start a node from `node-config/` with Docker (see NODE.md), then check it mines and serves RPC:

    curl -s -d '{"jsonrpc":"1.0","id":1,"method":"getblockcount","params":[]}' -H 'content-type: application/json' 127.0.0.1:28232

## Shielded assets
With the patched `zcash_tx_tool` pointed at the node:

    zcash_tx_tool zsa-issue --desc spl:test --amount 500 --to 1
    zcash_tx_tool zsa-transfer --asset <asset> --amount 120 --from 1 --to 2
    zcash_tx_tool zsa-burn --asset <asset> --amount 20 --from 2
    zcash_tx_tool zsa-balance --asset <asset> --accounts 3

Expected balances: account 1 holds 380, account 2 holds 100.

## App
Set `MONGO_URL` and `HELIUS_API_KEY`, run `npm start`, then open `/`, `/explorer`, `/bridge`, `/vote` and `/node`, and check `/api/health`.
