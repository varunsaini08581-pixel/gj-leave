/**
 * Web Push (VAPID) without any library: P-256 ECDSA signing in plain JavaScript (BigInt), so the
 * Apps Script server can sign the VAPID header itself. Pushes are sent WITHOUT a payload: the phone's
 * service worker then asks the server for the alert text (no message content travels through Google /
 * Apple / Mozilla push servers, and no payload encryption is needed).
 *
 * Owner, 12 Dec 2026: "notification on karo ... sirf uske kaam ki".
 */
(function (root) {
  'use strict';
  var P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var A = P - BigInt(3);
  var G = { x: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), y: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5') };
  var ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THREE = BigInt(3), FOUR = BigInt(4), EIGHT = BigInt(8);

  function mod(a, m) { var r = a % m; return r < ZERO ? r + m : r; }
  function inv(a, m) { // extended Euclid
    var t = ZERO, nt = ONE, r = m, nr = mod(a, m);
    while (nr !== ZERO) { var q = r / nr, x = t - q * nt; t = nt; nt = x; x = r - q * nr; r = nr; nr = x; }
    return mod(t, m);
  }
  // Jacobian coordinates: (X, Y, Z) stands for (X/Z^2, Y/Z^3). Z = 0 is the point at infinity.
  function dbl(p) {
    if (p.z === ZERO || p.y === ZERO) return { x: ZERO, y: ONE, z: ZERO };
    var yy = mod(p.y * p.y, P), s = mod(FOUR * p.x * yy, P), zz = mod(p.z * p.z, P);
    var m = mod(THREE * mod((p.x - zz) * (p.x + zz), P), P); // a = -3
    var x = mod(m * m - TWO * s, P);
    var y = mod(m * (s - x) - EIGHT * yy * yy, P);
    var z = mod(TWO * p.y * p.z, P);
    return { x: x, y: y, z: z };
  }
  function add(p, q) {
    if (p.z === ZERO) return q; if (q.z === ZERO) return p;
    var z1z1 = mod(p.z * p.z, P), z2z2 = mod(q.z * q.z, P);
    var u1 = mod(p.x * z2z2, P), u2 = mod(q.x * z1z1, P);
    var s1 = mod(p.y * q.z * z2z2, P), s2 = mod(q.y * p.z * z1z1, P);
    if (u1 === u2) return s1 === s2 ? dbl(p) : { x: ZERO, y: ONE, z: ZERO };
    var h = mod(u2 - u1, P), r = mod(s2 - s1, P), hh = mod(h * h, P), hhh = mod(h * hh, P), v = mod(u1 * hh, P);
    var x = mod(r * r - hhh - TWO * v, P);
    var y = mod(r * (v - x) - s1 * hhh, P);
    var z = mod(p.z * q.z * h, P);
    return { x: x, y: y, z: z };
  }
  function mul(k, pt) {
    var r = { x: ZERO, y: ONE, z: ZERO }, q = { x: pt.x, y: pt.y, z: ONE };
    while (k > ZERO) { if (k & ONE) r = add(r, q); q = dbl(q); k >>= ONE; }
    return r;
  }
  function affine(p) { var zi = inv(p.z, P), zi2 = mod(zi * zi, P); return { x: mod(p.x * zi2, P), y: mod(p.y * zi2 * zi, P) }; }

  function bytesToBig(b) { var h = '0x'; for (var i = 0; i < b.length; i++) h += ('0' + (b[i] & 255).toString(16)).slice(-2); return b.length ? BigInt(h) : ZERO; }
  function bigToBytes(x, len) { var h = x.toString(16); while (h.length < len * 2) h = '0' + h; var out = []; for (var i = 0; i < len; i++) out.push(parseInt(h.substr(i * 2, 2), 16)); return out; }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64url(bytes) {
    var s = '', i;
    for (i = 0; i + 2 < bytes.length; i += 3) { var n = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8) | (bytes[i + 2] & 255); s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]; }
    var rest = bytes.length - i;
    if (rest === 1) { var a = (bytes[i] & 255) << 16; s += B64[a >> 18] + B64[(a >> 12) & 63]; }
    if (rest === 2) { var b = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8); s += B64[b >> 18] + B64[(b >> 12) & 63] + B64[(b >> 6) & 63]; }
    return s;
  }
  function fromB64url(s) {
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) { var v = B64.indexOf(s[i]); if (v < 0) continue; buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } }
    return out;
  }
  function utf8(s) { var out = [], e = unescape(encodeURIComponent(s)); for (var i = 0; i < e.length; i++) out.push(e.charCodeAt(i)); return out; }

  /** A new key pair from 32+ random bytes: { d: hex, publicKey: base64url of the 65-byte uncompressed point }. */
  function makeKeys(random) {
    var d = mod(bytesToBig(random), N - ONE) + ONE;
    var q = affine(mul(d, G));
    return { d: d.toString(16), publicKey: b64url([4].concat(bigToBytes(q.x, 32), bigToBytes(q.y, 32))) };
  }
  /** ES256 signature (64 bytes r||s) of a SHA-256 hash, with a random nonce. */
  function sign(hash, dHex, random) {
    var d = BigInt('0x' + dHex), e = bytesToBig(hash);
    for (var tries = 0; tries < 8; tries++) {
      var k = mod(bytesToBig(random(tries)), N - ONE) + ONE;
      var r = mod(affine(mul(k, G)).x, N);
      if (r === ZERO) continue;
      var s = mod(inv(k, N) * (e + r * d), N);
      if (s === ZERO) continue;
      if (s > N / TWO) s = N - s; // low-S form
      return bigToBytes(r, 32).concat(bigToBytes(s, 32));
    }
    throw new Error('signing failed');
  }
  /**
   * The Authorization header for one push service (its origin is the JWT audience).
   * sha256(bytes) -> bytes; random(i) -> 32+ random bytes.
   */
  function vapidAuth(endpoint, keys, subject, nowMs, sha256, random) {
    var aud = /^(https:\/\/[^\/]+)/.exec(endpoint)[1];
    var head = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    var body = b64url(utf8(JSON.stringify({ aud: aud, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject })));
    var input = head + '.' + body;
    var sig = sign(sha256(utf8(input)), keys.d, random);
    return 'vapid t=' + input + '.' + b64url(sig) + ', k=' + keys.publicKey;
  }

  var api = { makeKeys: makeKeys, sign: sign, vapidAuth: vapidAuth, b64url: b64url, fromB64url: fromB64url, utf8: utf8 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GJWebPush = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
