# Alchemy on TRON Mainnet

Use Node.js 22 or later. From this directory, run `npm ci`. Copy `.env.example` to `.env` if it does not exist. Set `ALCHEMY_API_KEY` to your own key, and optionally set `FROM_ADDRESS` to a public TRON address starting with T. The default is the public WebNovels receiving address. Never enter a wallet secret. The scripts only read data.

- `npm run block` checks the Alchemy TRON endpoint with [eth_blockNumber](https://www.alchemy.com/docs/chains/tron/tron-api-endpoints/eth-block-number).
- `npm start` sends the requested [alchemy_getAssetTransfers](https://www.alchemy.com/docs/data/transfers-api/transfers-endpoints/alchemy-get-asset-transfers) compatibility check to the same TRON endpoint, prints its JSON response and exits nonzero for RPC errors. TRON is absent from the [Transfers API support list](https://www.alchemy.com/docs/reference/transfers-api-quickstart). The script converts the sender to the 20-byte hex format used by the EVM method. An unsupported method error gives no information about the sender's activity.
- `npm run sent` reads up to 20 confirmed [outgoing transactions](https://developers.tron.network/reference/get-transaction-info-by-account-address) through the public TronGrid API.
- `npm run tokens` reads up to 20 [outgoing TRC-20 transfers](https://developers.tron.network/reference/get-trc20-transaction-info-by-account-address) via TronGrid. These two optional commands send the public address to TronGrid and never include the Alchemy key. Public requests can be rate limited.
- `npm run logs` uses Alchemy [eth_getLogs](https://www.alchemy.com/docs/chains/tron/tron-api-endpoints/eth-get-logs) to find outbound Transfer events in the latest 10 blocks. This narrow sample excludes native TRX and may include other contracts using the same event signature. Empty results only apply to that block range.
- `npm test` runs offline tests.

This example has no connection to the production points ledger. The WebNovels TRON watcher needs both Solidity API and TronGrid v1 account history endpoints. A TRON JSON-RPC URL alone cannot replace them.
