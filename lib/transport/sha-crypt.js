'use strict';
// SHA-256-crypt ("$5$salt$hash", Ulrich Drepper's SHA-crypt), the form in which newer cameras keep their
// password. The device names the salt, and sometimes the rounds, in the login. Same as `openssl passwd -5`.

const crypto = require('node:crypto');

const ALPHABET = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ORDER = [0, 10, 20, 21, 1, 11, 12, 22, 2, 3, 13, 23, 24, 4, 14, 15, 25, 5, 6, 16, 26, 27, 7, 17, 18, 28, 8, 9, 19, 29];
const MAX_ROUNDS = 100_000; // the device chooses: nobody may keep this computer busy

const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts)).digest();
const times = (b, n) => Buffer.concat(Array(n).fill(b));
/** The 32 bytes again and again, `n` bytes in all. */
const stretch = (b, n) => times(b, Math.ceil(n / 32)).subarray(0, n);

function encode(value, chars) {
  let out = '';
  for (let i = 0; i < chars; i++, value >>= 6) {out += ALPHABET[value & 63];}
  return out;
}

/** @param {string} prefix "$5$salt$" or "$5$rounds=N$salt$" */
function sha256Crypt(password, prefix) {
  const m = /^\$5\$(?:rounds=(\d+)\$)?([^$]*)/.exec(String(prefix));
  if (!m) {throw new Error('not a SHA-256-crypt prefix');}
  const rounds = m[1] ? Math.max(1000, Number(m[1])) : 5000;
  if (rounds > MAX_ROUNDS) {throw new Error('too many rounds');}
  const saltText = m[2].slice(0, 16);
  const key = Buffer.from(String(password)), salt = Buffer.from(saltText);

  const b = sha(key, salt, key);
  const mix = [];
  for (let n = key.length; n; n >>= 1) {mix.push(n & 1 ? b : key);}
  let c = sha(key, salt, stretch(b, key.length), ...mix);
  const p = stretch(sha(times(key, key.length)), key.length);
  const s = stretch(sha(times(salt, 16 + c[0])), salt.length);
  for (let i = 0; i < rounds; i++) {
    c = sha(i & 1 ? p : c, i % 3 ? s : Buffer.alloc(0), i % 7 ? p : Buffer.alloc(0), i & 1 ? c : p);
  }
  let hash = '';
  for (let i = 0; i < ORDER.length; i += 3) {hash += encode((c[ORDER[i]] << 16) | (c[ORDER[i + 1]] << 8) | c[ORDER[i + 2]], 4);}
  hash += encode((c[31] << 8) | c[30], 3);
  return `$5$${m[1] ? `rounds=${rounds}$` : ''}${saltText}$${hash}`;
}

module.exports = { sha256Crypt };
