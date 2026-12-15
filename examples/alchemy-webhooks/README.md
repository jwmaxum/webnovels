# WebNovels · Alchemy Address Activity

This directory is for isolated testing. The deployed CF-03 receiver uses [private service bindings and the existing scheduled scanners](../../docs/launch/cf03-webhooks.md). Do not register duplicate subscriptions for a production wallet when running this example.

Use **Address Activity** for a receiving wallet. It can report both directions. A webhook is only a hint to rescan confirmed transfers. The existing scheduled scans stay on for all chains. The [GraphQL examples](https://www.alchemy.com/docs/reference/custom-webhooks-example) are useful for contract-specific events. No GraphQL query is needed here.

## Configure the isolated delivery test

This Worker is separate from Pages and the scheduled watchers. It has no Supabase credentials or payment permissions. It does not deploy with the site. Use a Cloudflare account with a workers.dev subdomain and Wrangler configured. From the repository root run

```powershell
node --test examples/alchemy-webhooks/worker.test.mjs
Set-Location examples/alchemy-webhooks
npx wrangler deploy
```

Use the exact HTTPS origin printed by Wrangler. In [Alchemy Dashboard](https://dashboard.alchemy.com/) open Webhooks, create one Address Activity webhook per supported mainnet, and append the indicated path to that origin. Use only the receiving address for that chain. Check the [chain availability](https://www.alchemy.com/docs/reference/address-activity-webhook) and the [free-plan cap](https://www.alchemy.com/pricing) before activating. Pause delivery until both settings for the route are in place.

| Mainnet | Receiving address | Path | Binding suffix | Accepted in WebNovels |
| --- | --- | --- | --- | --- |
| Ethereum | `0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA` | `/alchemy/eth` | `ETH` | ETH, USDC, USDT |
| Avalanche C-Chain | `0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA` | `/alchemy/avax` | `AVAX_C` | AVAX, USDC, USDT |
| Solana | `2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ` | `/alchemy/solana` | `SOLANA` | SOL only |

TRON remains on confirmed TRX and TRC-20 USDT scans. Alchemy TRON RPC support does not establish Address Activity support. There is no TRON webhook route.

Set each webhook's ID and its **own signing key** using the prompts below. The RPC API key and the Notify management token cannot validate deliveries. Never put keys in the URL, Git or client code.

```powershell
npx wrangler secret put WEBHOOK_ID_ETH
npx wrangler secret put SIGNING_KEY_ETH
npx wrangler secret put WEBHOOK_ID_AVAX_C
npx wrangler secret put SIGNING_KEY_AVAX_C
npx wrangler secret put WEBHOOK_ID_SOLANA
npx wrangler secret put SIGNING_KEY_SOLANA
npx wrangler tail
```

Send a signed test from each webhook in the [Alchemy quickstart](https://www.alchemy.com/docs/reference/notify-api-quickstart). A real transfer is unnecessary. The receiver requires a current event, the registered ID, ADDRESS_ACTIVITY and a matching mainnet. Check the signed sample's actual network label and envelope for each chain, especially Solana, before enabling live delivery. If the dashboard uses fixture values, inspect the schema and test offline. Keep signature validation enabled.

- HTTP 200 acknowledges a verified delivery. An unrelated EVM transfer also returns 200 without a log. A matching EVM batch or a Solana rescan hint prints only a fixed label and chain in test mode. A test with an unrelated recipient does not prove an inbound match.
- HTTP 401 indicates failed raw-body HMAC validation. HTTP 403 indicates an incorrect ID, network, type or timestamp. HTTP 400 or 413 indicates malformed or oversized data. HTTP 503 indicates incomplete configuration or a queue failure.
- The Solana filter checks the treasury's native balance increase in the transaction and metadata arrays shown in the dashboard. Confirm finalized native SOL transfers independently. Test fixtures cannot establish that a real deposit was credited.

## Before connecting to production

The supplied configuration uses `DELIVERY_TEST = "true"`. It never persists a payment or calls the live watcher. A production integration still needs a [Queue binding](https://developers.cloudflare.com/queues/get-started/) named `SCAN_HINTS` and a consumer before changing this setting. The optional producer waits for queue acceptance before HTTP 200. Deduplicate by chain and event ID, coalesce repeated hints and retain scheduled catch-up. Hints contain only the chain and event ID.

The consumer must request a normal locked scan for that chain. Use the canonical finalized receipt, the supported asset contract, exact integer units, destination, verified sender and order window. Keep the existing transaction uniqueness rules. Send ambiguous matches to manual review. Never grant points from a webhook payload, an asset name or a test event.

[Cloudflare secret configuration](https://developers.cloudflare.com/workers/configuration/secrets/) · [Alchemy signature verification](https://www.alchemy.com/docs/reference/notify-api-quickstart)
