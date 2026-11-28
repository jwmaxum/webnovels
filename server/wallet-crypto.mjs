// Pure Web API / Cloudflare Workers compatible Web3 signature verification (no node:* imports).
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map([...BASE58_ALPHABET].map((ch, idx) => [ch, idx]));

const MASK64 = (1n << 64n) - 1n;
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
];
const RHO = [
  0, 1, 62, 28, 27,
  36, 44, 6, 55, 20,
  3, 10, 43, 25, 39,
  41, 45, 15, 21, 8,
  18, 2, 61, 56, 14
];

const rotl64 = (x, n) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64;

export function keccak256(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input));
  const rate = 136; // 1088 bits
  const paddedLen = Math.ceil((bytes.length + 1) / rate) * rate || rate;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01; // Keccak-256 domain separator (not NIST 0x06)
  padded[paddedLen - 1] ^= 0x80;

  const state = new Array(25).fill(0n);
  const C = new Array(5).fill(0n);
  const D = new Array(5).fill(0n);
  const B = new Array(25).fill(0n);

  for (let offset = 0; offset < paddedLen; offset += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      const base = offset + i * 8;
      for (let b = 0; b < 8; b++) lane |= BigInt(padded[base + b]) << BigInt(8 * b);
      state[i] ^= lane;
    }
    for (let round = 0; round < 24; round++) {
      for (let x = 0; x < 5; x++) {
        C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
      }
      for (let x = 0; x < 5; x++) {
        D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
      }
      for (let y = 0; y < 5; y++) {
        const y5 = y * 5;
        for (let x = 0; x < 5; x++) {
          const idx = x + y5;
          const newX = y;
          const newY = (2 * x + 3 * y) % 5;
          B[newX + newY * 5] = rotl64(state[idx] ^ D[x], RHO[idx]);
        }
      }
      for (let y = 0; y < 5; y++) {
        const y5 = y * 5;
        for (let x = 0; x < 5; x++) {
          state[x + y5] = B[x + y5] ^ ((~B[(x + 1) % 5 + y5]) & B[(x + 2) % 5 + y5]);
        }
      }
      state[0] ^= KECCAK_RC[round];
    }
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    const lane = state[i];
    for (let b = 0; b < 8; b++) out[i * 8 + b] = Number((lane >> BigInt(8 * b)) & 0xffn);
  }
  return out;
}

export function base58Encode(bytes) {
  let num = 0n;
  for (const byte of bytes) num = (num << 8n) | BigInt(byte);
  const chars = [];
  while (num > 0n) {
    chars.push(BASE58_ALPHABET[Number(num % 58n)]);
    num /= 58n;
  }
  for (const byte of bytes) {
    if (byte === 0) chars.push('1');
    else break;
  }
  return chars.reverse().join('') || '1';
}

export function base58Decode(str) {
  if (typeof str !== 'string' || !str.length) return null;
  let zeros = 0;
  while (zeros < str.length && str[zeros] === '1') zeros++;
  let num = 0n;
  for (let i = zeros; i < str.length; i++) {
    const digit = BASE58_MAP.get(str[i]);
    if (digit === undefined) return null;
    num = num * 58n + BigInt(digit);
  }
  const tail = [];
  while (num > 0n) {
    tail.push(Number(num & 0xffn));
    num >>= 8n;
  }
  tail.reverse();
  const out = new Uint8Array(zeros + tail.length);
  out.set(tail, zeros);
  return out;
}

export async function base58CheckDecode(str) {
  const bytes = base58Decode(str);
  if (!bytes || bytes.length < 5) return null;
  const payload = bytes.slice(0, -4);
  const checksum = bytes.slice(-4);
  const first = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const second = new Uint8Array(await crypto.subtle.digest('SHA-256', first));
  for (let i = 0; i < 4; i++) if (checksum[i] !== second[i]) return null;
  return payload;
}

// secp256k1 domain parameters
const SECP_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const SECP_HALF_N = SECP_N >> 1n;
const SECP_G = [
  0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n,
  0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n
];

const mod = (a, m) => { const r = a % m; return r >= 0n ? r : r + m; };
function modPow(base, exp, m) {
  let res = 1n, b = mod(base, m), e = exp;
  while (e > 0n) {
    if (e & 1n) res = mod(res * b, m);
    b = mod(b * b, m);
    e >>= 1n;
  }
  return res;
}
const modInv = (a, m) => modPow(a, m - 2n, m); // Valid for prime P and prime N

function pointAdd(p1, p2) {
  if (!p1) return p2;
  if (!p2) return p1;
  const [x1, y1] = p1, [x2, y2] = p2;
  if (x1 === x2) {
    if (mod(y1 + y2, SECP_P) === 0n) return null;
    if (y1 === 0n) return null;
    const slope = mod(3n * x1 * x1 * modInv(2n * y1, SECP_P), SECP_P);
    const x3 = mod(slope * slope - 2n * x1, SECP_P);
    const y3 = mod(slope * (x1 - x3) - y1, SECP_P);
    return [x3, y3];
  }
  const slope = mod((y2 - y1) * modInv(x2 - x1, SECP_P), SECP_P);
  const x3 = mod(slope * slope - x1 - x2, SECP_P);
  const y3 = mod(slope * (x1 - x3) - y1, SECP_P);
  return [x3, y3];
}

function pointMul(k, pt) {
  let acc = null, addend = pt, scalar = mod(k, SECP_N);
  while (scalar > 0n) {
    if (scalar & 1n) acc = pointAdd(acc, addend);
    addend = pointAdd(addend, addend);
    scalar >>= 1n;
  }
  return acc;
}

const bytesToBigInt = bytes => {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
};
const bigIntToBytes32 = n => {
  const out = new Uint8Array(32);
  let v = n;
  for (let i = 31; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
};

export function hexToBytes(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (!clean.length || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function ecrecoverSecp256k1(digest32, signatureHex) {
  if (!(digest32 instanceof Uint8Array) || digest32.length !== 32) return null;
  const sig = hexToBytes(signatureHex);
  if (!sig || sig.length !== 65) return null;
  const r = bytesToBigInt(sig.slice(0, 32));
  const s = bytesToBigInt(sig.slice(32, 64));
  let v = sig[64];
  if (v === 27 || v === 28) v -= 27;
  if (v !== 0 && v !== 1) return null;
  if (r <= 0n || r >= SECP_P || r >= SECP_N || s <= 0n || s > SECP_HALF_N) return null;

  const alpha = mod(r * r * r + 7n, SECP_P);
  const beta = modPow(alpha, (SECP_P + 1n) / 4n, SECP_P);
  if (mod(beta * beta, SECP_P) !== alpha) return null;
  const ry = (beta & 1n) === BigInt(v) ? beta : SECP_P - beta;
  const R = [r, ry];

  const e = mod(bytesToBigInt(digest32), SECP_N);
  const rInv = modInv(r, SECP_N);
  const u1 = mod((SECP_N - e) * rInv, SECP_N);
  const u2 = mod(s * rInv, SECP_N);
  const Q = pointAdd(pointMul(u1, SECP_G), pointMul(u2, R));
  if (!Q) return null;

  const pub64 = new Uint8Array(64);
  pub64.set(bigIntToBytes32(Q[0]), 0);
  pub64.set(bigIntToBytes32(Q[1]), 32);
  return pub64;
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function normalizeWalletAddress(chain, address) {
  if (typeof address !== 'string') return null;
  const trimmed = address.trim();
  if (chain === 'EVM') {
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
    const addressBytes20 = hexToBytes(trimmed);
    return { chain: 'EVM', normalized: trimmed.toLowerCase(), display: trimmed, addressBytes20 };
  }
  if (chain === 'TRON') {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed)) return null;
    const payload = await base58CheckDecode(trimmed);
    if (!payload || payload.length !== 21 || payload[0] !== 0x41) return null;
    return { chain: 'TRON', normalized: trimmed, display: trimmed, addressBytes20: payload.slice(1, 21) };
  }
  if (chain === 'SOLANA') {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) return null;
    const bytes = base58Decode(trimmed);
    if (!bytes || bytes.length !== 32 || base58Encode(bytes) !== trimmed) return null;
    return { chain: 'SOLANA', normalized: trimmed, display: trimmed, publicKeyBytes32: bytes };
  }
  return null;
}

export function buildWalletChallengeMessage({ domain, chain, address, purpose, nonce, issuedAt, expiresAt }) {
  const actionLabel = purpose === 'LOGIN' ? '지갑 로그인 승인 (Web3 Auth)' : '회원 지갑 연결 승인';
  return [
    'WebNovels 지갑 본인 서명 확인',
    `도메인: ${domain}`,
    `요청: ${actionLabel}`,
    `체인: ${chain}`,
    `지갑 주소: ${address}`,
    `논스: ${nonce}`,
    `발급 시각: ${issuedAt}`,
    `만료 시각: ${expiresAt}`
  ].join('\n');
}

export async function verifyWalletSignature({ chain, address, message, signature }) {
  if (typeof message !== 'string' || !message.length || typeof signature !== 'string' || !signature.length) return false;
  const normalized = await normalizeWalletAddress(chain, address);
  if (!normalized) return false;
  const msgBytes = new TextEncoder().encode(message);

  try {
    if (chain === 'EVM' || chain === 'TRON') {
      const prefixStr = (chain === 'EVM' ? '\x19Ethereum Signed Message:\n' : '\x19TRON Signed Message:\n') + msgBytes.length;
      const prefixBytes = new TextEncoder().encode(prefixStr);
      const envelope = new Uint8Array(prefixBytes.length + msgBytes.length);
      envelope.set(prefixBytes, 0);
      envelope.set(msgBytes, prefixBytes.length);
      const digest = keccak256(envelope);
      const pub64 = ecrecoverSecp256k1(digest, signature.trim());
      if (!pub64) return false;
      const derived20 = keccak256(pub64).slice(12);
      return bytesEqual(derived20, normalized.addressBytes20);
    }

    if (chain === 'SOLANA') {
      const trimmedSig = signature.trim();
      let sig64 = hexToBytes(trimmedSig);
      if (!sig64) sig64 = base58Decode(trimmedSig);
      if (!sig64 || sig64.length !== 64) return false;
      const key = await crypto.subtle.importKey('raw', normalized.publicKeyBytes32, { name: 'Ed25519' }, false, ['verify']);
      return await crypto.subtle.verify('Ed25519', key, sig64, msgBytes);
    }
  } catch {
    return false;
  }
  return false;
}
