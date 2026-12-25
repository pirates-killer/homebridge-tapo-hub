'use strict';
// SPAKE2+ (RFC 9383, P-256 / SHA-256), the password exchange of the TPAP login: both sides prove that they
// know the password without sending it or anything it could be guessed from. The curve arithmetic is
// @noble/curves'. Checked against the RFC's test vectors in test/tpap.test.js.

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { p256 } = require('@noble/curves/nist.js');

const { Point } = p256;
const N_ORDER = Point.Fn.ORDER;
const M = Point.fromHex('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f');
const N = Point.fromHex('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49');

const bytes = (p) => Buffer.from(p.toBytes(false));
const big = (b) => BigInt(`0x${Buffer.from(b).toString('hex')}`);
const scalar = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
const hkdf = (key, info, length, salt = '') => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, length));
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/** Each part with its length in front (8 bytes, little endian). */
function transcript(...parts) {
  return Buffer.concat(parts.flatMap((p) => {
    const n = Buffer.alloc(8);
    n.writeBigUInt64LE(BigInt(p.length));
    return [n, p];
  }));
}

const pbkdf2 = promisify(crypto.pbkdf2);

/** The two password numbers: w0 and w1 from a slow hash of the credential (up to 2 s on a Raspberry Pi: not on the main thread). */
async function passwordScalars(credential, salt, iterations) {
  const d = await pbkdf2(credential, salt, iterations, 80, 'sha256');
  return { w0: big(d.subarray(0, 40)) % N_ORDER, w1: big(d.subarray(40)) % N_ORDER };
}

/** Our side of one exchange. `x`: our secret number (random; given in tests). */
function prover({ w0, w1, deviceShare, context, idProver = Buffer.alloc(0), idVerifier = Buffer.alloc(0), x }) {
  const secret = x ?? (big(crypto.randomBytes(48)) % (N_ORDER - 1n)) + 1n;
  const Y = Point.fromHex(Buffer.from(deviceShare).toString('hex')); // throws when it is not on the curve
  const X = Point.BASE.multiply(secret).add(M.multiply(w0));
  const T = Y.subtract(N.multiply(w0));
  if (T.is0()) {throw new Error('invalid share from the device');}
  const share = bytes(X);
  const main = crypto.createHash('sha256')
    .update(transcript(context, idProver, idVerifier, bytes(M), bytes(N), share, bytes(Y), bytes(T.multiply(secret)), bytes(T.multiply(w1)), scalar(w0)))
    .digest();
  const confirm = hkdf(main, 'ConfirmationKeys', 64);
  return {
    share,
    confirm: hmac(confirm.subarray(0, 32), bytes(Y)), // proves our password to the device
    expected: hmac(confirm.subarray(32), share), // what the device must answer to prove it knows it too
    key: hkdf(main, 'SharedKey', 32),
  };
}

module.exports = { prover, passwordScalars, hkdf, M, N, Point, transcript };
