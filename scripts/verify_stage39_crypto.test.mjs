import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  keccak256,
  base58Encode,
  base58Decode,
  base58CheckDecode,
  hexToBytes,
  ecrecoverSecp256k1,
  normalizeWalletAddress,
  buildWalletChallengeMessage,
  verifyWalletSignature
} from '../server/wallet-crypto.mjs';

const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const GX = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const GY = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const mod = (a, m) => { const r = a % m; return r >= 0n ? r : r + m; };
function modPow(base, exp, m) { let r = 1n, b = mod(base, m), e = exp; while (e > 0n) { if (e & 1n) r = mod(r * b, m); b = mod(b * b, m); e >>= 1n; } return r; }
const modInv = (a, m) => modPow(a, m - 2n, m);
function pointAdd(p1, p2) {
  if (!p1) return p2;
  if (!p2) return p1;
  const [x1, y1] = p1, [x2, y2] = p2;
  if (x1 === x2) {
    if (mod(y1 + y2, P) === 0n || y1 === 0n) return null;
    const s = mod(3n * x1 * x1 * modInv(2n * y1, P), P);
    const x3 = mod(s * s - 2n * x1, P);
    return [x3, mod(s * (x1 - x3) - y1, P)];
  }
  const s = mod((y2 - y1) * modInv(x2 - x1, P), P);
  const x3 = mod(s * s - x1 - x2, P);
  return [x3, mod(s * (x1 - x3) - y1, P)];
}
function pointMul(k, pt) {
  let acc = null, addend = pt, s = mod(k, N);
  while (s > 0n) { if (s & 1n) acc = pointAdd(acc, addend); addend = pointAdd(addend, addend); s >>= 1n; }
  return acc;
}
const toBytes32 = n => { const o = new Uint8Array(32); let v = n; for (let i = 31; i >= 0; i--) { o[i] = Number(v & 0xffn); v >>= 8n; } return o; };
const toHex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

export function signSecpDigestWithKey(privBigInt, digest32, kBigInt = 0x123456789abcdef123456789abcdef123456789abcdef123456789abcdef1234n) {
  const pub = pointMul(privBigInt, [GX, GY]);
  const pub64 = new Uint8Array(64);
  pub64.set(toBytes32(pub[0]), 0);
  pub64.set(toBytes32(pub[1]), 32);
  const evmBytes20 = keccak256(pub64).slice(12);

  const R = pointMul(kBigInt, [GX, GY]);
  const r = mod(R[0], N);
  let recId = Number(R[1] & 1n);
  let e = 0n; for (const b of digest32) e = (e << 8n) | BigInt(b);
  let s = mod(modInv(kBigInt, N) * (e + r * privBigInt), N);
  if (s > (N >> 1n)) {
    s = N - s;
    recId ^= 1;
  }
  const sig = new Uint8Array(65);
  sig.set(toBytes32(r), 0);
  sig.set(toBytes32(s), 32);
  sig[64] = 27 + recId;
  return { signatureHex: '0x' + toHex(sig), evmBytes20, r, s, recId };
}

export function tronAddressFromBytes20(bytes20) {
  const payload = new Uint8Array(21);
  payload[0] = 0x41;
  payload.set(bytes20, 1);
  const c1 = createHash('sha256').update(payload).digest();
  const c2 = createHash('sha256').update(c1).digest();
  const full = new Uint8Array(25);
  full.set(payload, 0);
  full.set(c2.subarray(0, 4), 21);
  return base58Encode(full);
}

test('keccak256 matches Ethereum reference test vectors and rejects NIST padding confusion', () => {
  assert.equal(toHex(keccak256(new Uint8Array(0))), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(toHex(keccak256('testing')), '5f16f4c7f149ac4f9510d9cf8cf384038ad348b3bcdc01915f95de12df9d1b02');
});

test('normalizeWalletAddress validates production EVM, Tron, and Solana public addresses and rejects malformed inputs', async () => {
  const evm = await normalizeWalletAddress('EVM', '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA');
  assert.equal(evm.normalized, '0x1b2f836e623a87144c3dc22b0bd94344ec9cbdda');

  const tron = await normalizeWalletAddress('TRON', 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM');
  assert.equal(tron.normalized, 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM');
  assert.equal(await normalizeWalletAddress('TRON', 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMN'), null);

  const sol = await normalizeWalletAddress('SOLANA', '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ');
  assert.equal(sol.publicKeyBytes32.length, 32);
  assert.equal(await normalizeWalletAddress('SOLANA', '0S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ'), null);
  assert.equal(await normalizeWalletAddress('METAL', '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA'), null);
  assert.ok(base58Decode(tron.normalized));
  assert.ok(await base58CheckDecode(tron.normalized));
});

test('EVM EIP-191 and Tron TIP-191 signature verification pass genuine signatures and reject tampering or high-S malleability', async () => {
  const priv = 0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318n;
  const pub = pointMul(priv, [GX, GY]);
  const pub64 = new Uint8Array(64);
  pub64.set(toBytes32(pub[0]), 0);
  pub64.set(toBytes32(pub[1]), 32);
  const bytes20 = keccak256(pub64).slice(12);
  const evmAddr = '0x' + toHex(bytes20);
  const tronAddr = tronAddressFromBytes20(bytes20);

  const msg = buildWalletChallengeMessage({
    domain: 'app.test', chain: 'EVM', address: evmAddr, purpose: 'LOGIN',
    nonce: '0123456789abcdef0123456789abcdef', issuedAt: '2026-11-28T00:00:00.000Z', expiresAt: '2026-11-28T00:05:00.000Z'
  });
  const msgBytes = new TextEncoder().encode(msg);
  const evmEnv = new Uint8Array([...new TextEncoder().encode('\x19Ethereum Signed Message:\n' + msgBytes.length), ...msgBytes]);
  const evmSigned = signSecpDigestWithKey(priv, keccak256(evmEnv));
  assert.equal(await verifyWalletSignature({ chain: 'EVM', address: evmAddr, message: msg, signature: evmSigned.signatureHex }), true);
  assert.equal(await verifyWalletSignature({ chain: 'EVM', address: evmAddr, message: msg + '!', signature: evmSigned.signatureHex }), false);
  assert.equal(await verifyWalletSignature({ chain: 'EVM', address: '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA', message: msg, signature: evmSigned.signatureHex }), false);

  // High-S signature must fail ecrecoverSecp256k1 & verifyWalletSignature
  const highS = N - evmSigned.s;
  const malleated = new Uint8Array(hexToBytes(evmSigned.signatureHex));
  malleated.set(toBytes32(highS), 32);
  malleated[64] = 27 + (evmSigned.recId ^ 1);
  assert.equal(ecrecoverSecp256k1(keccak256(evmEnv), '0x' + toHex(malleated)), null);
  assert.equal(await verifyWalletSignature({ chain: 'EVM', address: evmAddr, message: msg, signature: '0x' + toHex(malleated) }), false);

  // Tron TIP-191
  const tronMsg = buildWalletChallengeMessage({
    domain: 'app.test', chain: 'TRON', address: tronAddr, purpose: 'LINK',
    nonce: 'fedcba9876543210fedcba9876543210', issuedAt: '2026-11-28T00:00:00.000Z', expiresAt: '2026-11-28T00:05:00.000Z'
  });
  const tronBytes = new TextEncoder().encode(tronMsg);
  const tronEnv = new Uint8Array([...new TextEncoder().encode('\x19TRON Signed Message:\n' + tronBytes.length), ...tronBytes]);
  const tronSigned = signSecpDigestWithKey(priv, keccak256(tronEnv));
  assert.equal(await verifyWalletSignature({ chain: 'TRON', address: tronAddr, message: tronMsg, signature: tronSigned.signatureHex }), true);
  assert.equal(await verifyWalletSignature({ chain: 'TRON', address: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', message: tronMsg, signature: tronSigned.signatureHex }), false);
});

test('Solana Ed25519 verification accepts hex and Base58 signatures and rejects tampered payloads', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const solAddr = base58Encode(pubRaw);
  const msg = buildWalletChallengeMessage({
    domain: 'app.test', chain: 'SOLANA', address: solAddr, purpose: 'LOGIN',
    nonce: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', issuedAt: '2026-11-28T00:00:00.000Z', expiresAt: '2026-11-28T00:05:00.000Z'
  });
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(msg)));
  assert.equal(await verifyWalletSignature({ chain: 'SOLANA', address: solAddr, message: msg, signature: toHex(sig) }), true);
  assert.equal(await verifyWalletSignature({ chain: 'SOLANA', address: solAddr, message: msg, signature: base58Encode(sig) }), true);
  assert.equal(await verifyWalletSignature({ chain: 'SOLANA', address: solAddr, message: msg + 'x', signature: base58Encode(sig) }), false);
  assert.equal(await verifyWalletSignature({ chain: 'SOLANA', address: '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ', message: msg, signature: toHex(sig) }), false);
});
