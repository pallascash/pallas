# Running a node

Download `/pallas.tgz` from a running app (or build `bin/zebrad` yourself, see README), unpack it, then:

```
docker build -f Dockerfile.node -t pallas-node .
docker run -d -p 28233:28233 -v pallas-node-data:/data pallas-node
```

Set the seed peer in `node-config/node.toml` (`initial_testnet_peers`, for example `seed.pallas.cash:28233`). To mine, set `miner_address` there and `internal_miner = true`.
