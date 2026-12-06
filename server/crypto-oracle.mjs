// Zero-dependency Cloudflare Workers & Node 24 compatible UTC+9 (KST) crypto oracle & tier pricing.
export const TREASURY_WALLETS = Object.freeze({
  TRON: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM',
  SOLANA: '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ',
  EVM: '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA'
});

export const SUPPORTED_CURRENCIES = Object.freeze(['TRX', 'SOL', 'AVAX', 'BNB', 'USDT', 'USDC', 'ETH']);

export const CRYPTO_TOPUP_TIERS = Object.freeze([
  Object.freeze({ code: 'KRW_3000', krwAmount: 3000, basePoints: 3000, bonusPoints: 0, totalPoints: 3000, recommended: false, label: '3,000원 (3,000P)' }),
  Object.freeze({ code: 'KRW_5000', krwAmount: 5000, basePoints: 5000, bonusPoints: 0, totalPoints: 5000, recommended: false, label: '5,000원 (5,000P)' }),
  Object.freeze({ code: 'KRW_10000', krwAmount: 10000, basePoints: 10000, bonusPoints: 0, totalPoints: 10000, recommended: true, label: '10,000원 기본 추천 (10,000P)' }),
  Object.freeze({ code: 'KRW_30000', krwAmount: 30000, basePoints: 30000, bonusPoints: 1500, totalPoints: 31500, recommended: false, label: '30,000원 (+5% 31,500P)' }),
  Object.freeze({ code: 'KRW_50000', krwAmount: 50000, basePoints: 50000, bonusPoints: 5000, totalPoints: 55000, recommended: false, label: '50,000원 (+10% 55,000P)' }),
  Object.freeze({ code: 'KRW_100000', krwAmount: 100000, basePoints: 100000, bonusPoints: 15000, totalPoints: 115000, recommended: false, label: '100,000원 (+15% 115,000P)' })
]);

export const CRYPTO_PAYMENT_ASSETS = Object.freeze({
  TRX_TRON: Object.freeze({ code: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON', label: 'TRX (Tron)', decimals: 6, contractAddress: null, minConfirmations: 19, treasuryAddress: TREASURY_WALLETS.TRON }),
  USDT_TRON: Object.freeze({ code: 'USDT_TRON', currency: 'USDT', chain: 'TRON', network: 'TRON', label: 'USDT (TRC-20)', decimals: 6, contractAddress: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', minConfirmations: 19, treasuryAddress: TREASURY_WALLETS.TRON }),
  SOL_SOLANA: Object.freeze({ code: 'SOL_SOLANA', currency: 'SOL', chain: 'SOLANA', network: 'SOLANA', label: 'SOL (Solana)', decimals: 9, contractAddress: null, minConfirmations: 1, treasuryAddress: TREASURY_WALLETS.SOLANA }),
  USDT_SOLANA: Object.freeze({ code: 'USDT_SOLANA', currency: 'USDT', chain: 'SOLANA', network: 'SOLANA', label: 'USDT (Solana SPL)', decimals: 6, contractAddress: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', minConfirmations: 1, treasuryAddress: TREASURY_WALLETS.SOLANA }),
  USDC_SOLANA: Object.freeze({ code: 'USDC_SOLANA', currency: 'USDC', chain: 'SOLANA', network: 'SOLANA', label: 'USDC (Solana SPL)', decimals: 6, contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', minConfirmations: 1, treasuryAddress: TREASURY_WALLETS.SOLANA }),
  AVAX_AVAX_C: Object.freeze({ code: 'AVAX_AVAX_C', currency: 'AVAX', chain: 'EVM', network: 'AVAX_C', label: 'AVAX (Avalanche C-Chain)', decimals: 18, contractAddress: null, minConfirmations: 3, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDT_AVAX_C: Object.freeze({ code: 'USDT_AVAX_C', currency: 'USDT', chain: 'EVM', network: 'AVAX_C', label: 'USDT (Avalanche C-Chain)', decimals: 6, contractAddress: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', minConfirmations: 3, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDC_AVAX_C: Object.freeze({ code: 'USDC_AVAX_C', currency: 'USDC', chain: 'EVM', network: 'AVAX_C', label: 'USDC (Avalanche C-Chain)', decimals: 6, contractAddress: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', minConfirmations: 3, treasuryAddress: TREASURY_WALLETS.EVM }),
  BNB_BSC: Object.freeze({ code: 'BNB_BSC', currency: 'BNB', chain: 'EVM', network: 'BSC', label: 'BNB (BNB Smart Chain)', decimals: 18, contractAddress: null, minConfirmations: 6, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDT_BSC: Object.freeze({ code: 'USDT_BSC', currency: 'USDT', chain: 'EVM', network: 'BSC', label: 'USDT (BEP-20)', decimals: 18, contractAddress: '0x55d398326f99059fF775485246999027B3197955', minConfirmations: 6, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDC_BSC: Object.freeze({ code: 'USDC_BSC', currency: 'USDC', chain: 'EVM', network: 'BSC', label: 'USDC (BEP-20)', decimals: 18, contractAddress: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', minConfirmations: 6, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDT_ETH: Object.freeze({ code: 'USDT_ETH', currency: 'USDT', chain: 'EVM', network: 'ETH', label: 'USDT (Ethereum ERC-20)', decimals: 6, contractAddress: '0xdAC17F958D2ee523a2206206994597C13D831ec7', minConfirmations: 2, treasuryAddress: TREASURY_WALLETS.EVM }),
  USDC_ETH: Object.freeze({ code: 'USDC_ETH', currency: 'USDC', chain: 'EVM', network: 'ETH', label: 'USDC (Ethereum ERC-20)', decimals: 6, contractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', minConfirmations: 2, treasuryAddress: TREASURY_WALLETS.EVM }),
  ETH_ETH: Object.freeze({ code: 'ETH_ETH', currency: 'ETH', chain: 'EVM', network: 'ETH', label: 'ETH (Ethereum Mainnet)', decimals: 18, contractAddress: null, minConfirmations: 2, treasuryAddress: TREASURY_WALLETS.EVM })
});

export const CRYPTO_CHECKOUT_ASSETS = Object.freeze(Object.fromEntries(
  Object.entries(CRYPTO_PAYMENT_ASSETS).filter(([code,asset]) => asset.network !== 'BSC' && code !== 'USDC_SOLANA' && code !== 'USDT_SOLANA')
));

const UPBIT_MARKETS = Object.freeze({
  'KRW-ETH': 'ETH',
  'KRW-TRX': 'TRX',
  'KRW-SOL': 'SOL',
  'KRW-AVAX': 'AVAX',
  'KRW-USDT': 'USDT',
  'KRW-USDC': 'USDC'
});

const COINGECKO_IDS = Object.freeze({
  ethereum: 'ETH',
  tron: 'TRX',
  solana: 'SOL',
  'avalanche-2': 'AVAX',
  binancecoin: 'BNB',
  tether: 'USDT',
  'usd-coin': 'USDC'
});

export function formatKstTimestamp(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}+09:00`;
}

export function formatUnitsDecimal(unitsBigInt, decimals) {
  const s = unitsBigInt.toString();
  if (decimals === 0) return s;
  const padded = s.padStart(decimals + 1, '0');
  const intPart = padded.slice(0, padded.length - decimals);
  const fracPart = padded.slice(padded.length - decimals).replace(/0+$/, '');
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

export function computeCryptoUnits(krwAmount, krwPrice, decimals) {
  if (!Number.isInteger(krwAmount) || krwAmount <= 0 || !Number.isFinite(krwPrice) || krwPrice <= 0) {
    throw Object.assign(Error('INVALID_QUOTE'), { code: 'PRICE_ORACLE_UNAVAILABLE', status: 503 });
  }
  const priceMicro = BigInt(Math.round(krwPrice * 1_000_000));
  if (priceMicro <= 0n) {
    throw Object.assign(Error('INVALID_QUOTE'), { code: 'PRICE_ORACLE_UNAVAILABLE', status: 503 });
  }
  const numerator = BigInt(krwAmount) * (10n ** BigInt(decimals)) * 1_000_000n;
  const units = (numerator + priceMicro - 1n) / priceMicro; // ceiling avoids truncation underpayment
  return {
    unitsStr: units.toString(),
    amountDecimal: formatUnitsDecimal(units, decimals)
  };
}

export async function fetchKstCryptoQuotes({ fetchImpl = fetch, env = {}, now = () => Date.now(), allowPartial = false, maxAgeMs } = {}) {
  const upbitUrl = env.CRYPTO_ORACLE_UPBIT_URL || 'https://api.upbit.com/v1/ticker?markets=' + Object.keys(UPBIT_MARKETS).join(',');
  const cgUrl = env.CRYPTO_ORACLE_COINGECKO_URL || 'https://api.coingecko.com/api/v3/simple/price?ids=' + Object.keys(COINGECKO_IDS).join(',') + '&vs_currencies=krw' + (maxAgeMs ? '&include_last_updated_at=true' : '');
  const fresh = timestamp => {
    const age = now() - Number(timestamp);
    return Number.isFinite(age) && age >= -60000 && age <= maxAgeMs;
  };

  const prices = {};
  const sources = {};
  const fetchJson = async url => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: controller.signal, cf: { cacheTtl: 20, cacheEverything: true } });
      return res.ok ? await res.json() : null;
    } finally { clearTimeout(timeout); }
  };

  const bithumbMarkets = {...UPBIT_MARKETS, 'KRW-BNB': 'BNB'};
  const bithumbUrl = env.CRYPTO_ORACLE_BITHUMB_URL || 'https://api.bithumb.com/v1/ticker?markets=' + Object.keys(bithumbMarkets).join(',');
  const [upbitData, cgData, bithumbData] = await Promise.all([
    fetchJson(upbitUrl).catch(() => null),
    fetchJson(cgUrl).catch(() => null),
    fetchJson(bithumbUrl).catch(() => null)
  ]);

  if (Array.isArray(upbitData)) {
    for (const row of upbitData) {
      const currency = UPBIT_MARKETS[row?.market];
      const price = Number(row?.trade_price);
      if (currency && Number.isFinite(price) && price > 0 && (!maxAgeMs || fresh(row.trade_timestamp ?? row.timestamp))) {
        prices[currency] = price;
        sources[currency] = 'upbit-krw';
      }
    }
  }
  if (Array.isArray(bithumbData)) {
    for (const row of bithumbData) {
      const currency = bithumbMarkets[row?.market];
      const price = Number(row?.trade_price);
      const age = now() - Number(row?.timestamp);
      if (currency && !prices[currency] && Number.isFinite(price) && price > 0 && age >= -60000 && age <= (maxAgeMs ?? 900000)) {
        prices[currency] = price;
        sources[currency] = 'bithumb-krw';
      }
    }
  }
  if (cgData && typeof cgData === 'object') {
    for (const [id, currency] of Object.entries(COINGECKO_IDS)) {
      if (prices[currency]) continue;
      const price = Number(cgData?.[id]?.krw);
      if (Number.isFinite(price) && price > 0 && (!maxAgeMs || fresh(Number(cgData[id]?.last_updated_at) * 1000))) {
        prices[currency] = price;
        sources[currency] = 'coingecko-krw';
      }
    }
  }

  const currencies = SUPPORTED_CURRENCIES.filter(currency => Number.isFinite(prices[currency]) && prices[currency] > 0);
  if (!currencies.length || (!allowPartial && currencies.length !== SUPPORTED_CURRENCIES.length)) {
    throw Object.assign(Error('Incomplete KRW market prices'), { code: 'PRICE_ORACLE_UNAVAILABLE', status: 503 });
  }

  const nowDate = new Date(now());
  return {
    quotedAt: nowDate.toISOString(),
    quotedAtKst: formatKstTimestamp(nowDate),
    timezone: 'Asia/Seoul',
    prices,
    sources,
    treasuryWallets: TREASURY_WALLETS,
    currencies,
    tiers: CRYPTO_TOPUP_TIERS,
    assets: Object.values(CRYPTO_CHECKOUT_ASSETS).filter(asset => currencies.includes(asset.currency))
  };
}
