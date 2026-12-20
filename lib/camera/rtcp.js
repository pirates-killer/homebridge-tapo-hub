'use strict';
// Reads the reception reports the iPhone sends during live view (SRTCP, RFC 3711 + RFC 3550):
// packets lost, jitter, and "picture lost" requests. Used for diagnostics only: how well the
// live view actually arrives on the phone.

const crypto = require('node:crypto');

/** SRTP key derivation (RFC 3711 §4.3, key derivation rate 0): n bytes for this label. */
function derive(masterKey, masterSalt, label, n) {
  const x = Buffer.alloc(16);
  masterSalt.copy(x, 0, 0, 14);
  x[7] ^= label; // label sits at byte 7 of the 14-byte salt (key_id = label || index, index 0)
  const c = crypto.createCipheriv('aes-128-ctr', masterKey, x);
  return Buffer.concat([c.update(Buffer.alloc(n)), c.final()]);
}

class SrtcpReader {
  /** @param {Buffer} keySalt 30 bytes: master key (16) + master salt (14) */
  constructor(keySalt) {
    const key = keySalt.subarray(0, 16), salt = keySalt.subarray(16, 30);
    this.encKey = derive(key, salt, 0x03, 16);
    this.authKey = derive(key, salt, 0x04, 20);
    this.salt = derive(key, salt, 0x05, 14);
  }

  /** Decrypts one SRTCP packet; returns the plain compound RTCP, or null if it doesn't check out. */
  decrypt(pkt) {
    if (pkt.length < 8 + 4 + 10) {return null;}
    const tagAt = pkt.length - 10;
    const tag = pkt.subarray(tagAt);
    const mac = crypto.createHmac('sha1', this.authKey).update(pkt.subarray(0, tagAt)).digest().subarray(0, 10);
    if (!crypto.timingSafeEqual(mac, tag)) {return null;}
    const word = pkt.readUInt32BE(tagAt - 4);
    const encrypted = Boolean(word & 0x80000000);
    const index = word & 0x7fffffff;
    const head = pkt.subarray(0, 8), body = pkt.subarray(8, tagAt - 4);
    if (!encrypted) {return Buffer.concat([head, body]);}
    const iv = Buffer.alloc(16);
    this.salt.copy(iv, 0);
    const ssrc = pkt.readUInt32BE(4);
    iv.writeUInt32BE((iv.readUInt32BE(4) ^ ssrc) >>> 0, 4);
    iv.writeUInt32BE((iv.readUInt32BE(10) ^ index) >>> 0, 10);
    const c = crypto.createCipheriv('aes-128-ctr', this.encKey, iv);
    return Buffer.concat([head, c.update(body), c.final()]);
  }
}

/** Compound RTCP → { reports: [{ ssrc, fractionLost, lost, highestSeq, jitter }], pli, fir, packets }. */
function parseRtcp(buf) {
  const out = { reports: [], pli: 0, fir: 0, packets: [] };
  let off = 0;
  while (off + 4 <= buf.length) {
    const v = buf[off] >> 6;
    const count = buf[off] & 0x1f;
    const pt = buf[off + 1];
    const len = (buf.readUInt16BE(off + 2) + 1) * 4;
    if (v !== 2 || off + len > buf.length) {break;}
    out.packets.push(pt);
    if (pt === 200 || pt === 201) {
      let p = off + 8 + (pt === 200 ? 20 : 0);
      for (let i = 0; i < count && p + 24 <= off + len; i++, p += 24) {
        const lostRaw = buf.readUIntBE(p + 5, 3);
        out.reports.push({
          ssrc: buf.readUInt32BE(p),
          fractionLost: buf[p + 4] / 256,
          lost: lostRaw & 0x800000 ? lostRaw - 0x1000000 : lostRaw,
          highestSeq: buf.readUInt32BE(p + 8),
          jitter: buf.readUInt32BE(p + 12),
        });
      }
    } else if (pt === 206 && count === 1) {
      out.pli++;
    } else if (pt === 206 && count === 4) {
      out.fir++;
    }
    off += len;
  }
  return out;
}

/** Encrypts plain RTCP as SRTCP (used by the tests to check the reader). */
function encryptSrtcp(keySalt, plain, index) {
  const r = new SrtcpReader(keySalt);
  const iv = Buffer.alloc(16);
  r.salt.copy(iv, 0);
  iv.writeUInt32BE((iv.readUInt32BE(4) ^ plain.readUInt32BE(4)) >>> 0, 4);
  iv.writeUInt32BE((iv.readUInt32BE(10) ^ index) >>> 0, 10);
  const c = crypto.createCipheriv('aes-128-ctr', r.encKey, iv);
  const body = Buffer.concat([c.update(plain.subarray(8)), c.final()]);
  const word = Buffer.alloc(4);
  word.writeUInt32BE((0x80000000 | index) >>> 0);
  const signed = Buffer.concat([plain.subarray(0, 8), body, word]);
  const tag = crypto.createHmac('sha1', r.authKey).update(signed).digest().subarray(0, 10);
  return Buffer.concat([signed, tag]);
}

module.exports = { SrtcpReader, parseRtcp, encryptSrtcp, derive };
