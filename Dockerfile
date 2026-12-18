# Node binaries are built from the merged ZSA tree (see README) and shipped prebuilt in bin/.
FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libssl3t64 libsqlite3-0 \
  && rm -rf /var/lib/apt/lists/*
# Sapling proving parameters used by the shielded asset builder
RUN mkdir -p /root/.zcash-params && cd /root/.zcash-params \
  && curl -fsSLO https://download.z.cash/downloads/sapling-spend.params \
  && curl -fsSLO https://download.z.cash/downloads/sapling-output.params
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN chmod +x bin/zebrad bin/zcash_tx_tool
ENV DATA_DIR=/data/chain NODE_BIN=/app/bin/zebrad TX_TOOL_BIN=/app/bin/zcash_tx_tool
EXPOSE 3000 28233
CMD ["node", "server.js"]
