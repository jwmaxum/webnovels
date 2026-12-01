import test from 'node:test';

test('Bithumb fills live KRW markets during upstream outages and partial quotes cannot advertise stale assets', async () => {
  const timestamp=Date.now();
  const quotes=await fetchKstCryptoQuotes({now:()=>timestamp,allowPartial:true,fetchImpl:async url=>
    url.includes('bithumb') ? Response.json([{market:'KRW-BNB',trade_price:900000,timestamp},
      {market:'KRW-SOL',trade_price:100,timestamp:timestamp-3600000}]) : new Response(null,{status:429})});
  assert.deepEqual(quotes.prices,{BNB:900000});
  assert.equal(quotes.sources.BNB,'bithumb-krw');
  assert.deepEqual(quotes.assets.map(asset=>asset.code),['BNB_BSC']);
});
import assert from 'node:assert/strict';
import {
  TREASURY_WALLETS,
  SUPPORTED_CURRENCIES,
  CRYPTO_TOPUP_TIERS,
  CRYPTO_PAYMENT_ASSETS,
  computeCryptoUnits,
  fetchKstCryptoQuotes,
  formatKstTimestamp
} from '../server/crypto-oracle.mjs';

test('treasury wallets, native ETH and all six KRW bonus tiers match the published policy', () => {
  assert.equal(TREASURY_WALLETS.TRON, 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM');
  assert.equal(TREASURY_WALLETS.SOLANA, '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ');
  assert.equal(TREASURY_WALLETS.EVM, '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA');

  assert.deepEqual([...SUPPORTED_CURRENCIES], ['TRX', 'SOL', 'AVAX', 'BNB', 'USDT', 'USDC', 'ETH']);
  assert.deepEqual(CRYPTO_TOPUP_TIERS.map(t => [t.krwAmount, t.totalPoints]),
    [[3000,3000],[5000,5000],[10000,10000],[30000,31500],[50000,55000],[100000,115000]]);
  assert.equal(CRYPTO_PAYMENT_ASSETS.ETH_ETH.contractAddress, null);
  assert.equal(CRYPTO_PAYMENT_ASSETS.ETH_ETH.decimals, 18);
  assert.ok(!SUPPORTED_CURRENCIES.includes('METAL'));
  assert.ok(!Object.values(CRYPTO_PAYMENT_ASSETS).some(a => a.currency === 'METAL'));

  const rec = CRYPTO_TOPUP_TIERS.find(t => t.recommended);
  assert.equal(rec.code, 'KRW_10000');
  assert.equal(rec.krwAmount, 10000);
  assert.equal(rec.totalPoints, 10000);
});

test('computeCryptoUnits uses exact BigInt ceiling math across 6, 9, and 18 decimals', () => {
  // 10,000 KRW at 250 KRW/TRX = 40 TRX = 40_000_000 sun (decimals=6)
  const trx = computeCryptoUnits(10000, 250, 6);
  assert.equal(trx.unitsStr, '40000000');
  assert.equal(trx.amountDecimal, '40');

  // 10,000 KRW at 1,400 KRW/USDT = 7.142858 USDT (ceiling at 6 decimals)
  const usdt = computeCryptoUnits(10000, 1400, 6);
  assert.equal(usdt.unitsStr, '7142858');
  assert.equal(usdt.amountDecimal, '7.142858');

  // 10,000 KRW at 800,000 KRW/BNB = 0.0125 BNB (18 decimals)
  const bnb = computeCryptoUnits(10000, 800000, 18);
  assert.equal(bnb.unitsStr, '12500000000000000');
  assert.equal(bnb.amountDecimal, '0.0125');
});

test('fetchKstCryptoQuotes aggregates Upbit/CoinGecko KRW prices with KST +09:00 timestamp and fails closed when incomplete', async () => {
  const fixedNow = Date.parse('2026-11-28T09:00:00.000Z'); // 18:00:00+09:00 KST
  assert.equal(formatKstTimestamp(new Date(fixedNow)), '2026-11-28T18:00:00+09:00');

  const quotes = await fetchKstCryptoQuotes({
    now: () => fixedNow,
    fetchImpl: async url => {
      if (url.includes('upbit')) {
        return Response.json([
          { market: 'KRW-ETH', trade_price: 3200001 },
          { market: 'KRW-TRX', trade_price: 250 },
          { market: 'KRW-SOL', trade_price: 280000 },
          { market: 'KRW-AVAX', trade_price: 40000 },
          { market: 'KRW-USDT', trade_price: 1400 },
          { market: 'KRW-USDC', trade_price: 1400 }
        ]);
      }
      return Response.json({ binancecoin: { krw: 800000 } });
    }
  });
  assert.equal(quotes.quotedAtKst, '2026-11-28T18:00:00+09:00');
  assert.equal(quotes.prices.TRX, 250);
  assert.equal(quotes.prices.BNB, 800000);
  assert.equal(quotes.prices.ETH, 3200001);
  assert.deepEqual(computeCryptoUnits(3000, quotes.prices.ETH, 18),
    { unitsStr: '937499707031342', amountDecimal: '0.000937499707031342' });
  assert.equal(quotes.sources.TRX, 'upbit-krw');
  assert.equal(quotes.sources.BNB, 'coingecko-krw');

  await assert.rejects(() => fetchKstCryptoQuotes({
    fetchImpl: async url => url.includes('upbit') ? Response.json([]) : Response.json({ binancecoin: { krw: 800000 } })
  }), { code: 'PRICE_ORACLE_UNAVAILABLE' });
});
