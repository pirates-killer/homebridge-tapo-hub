'use strict';
// When there is no usable ffmpeg: what the file really is (read from its header, so the message can
// say "32-bit ffmpeg on a 64-bit system"), and the command that puts it right where we know one.

const fs = require('node:fs');

const NO_FILE = 'there is no such file';
const CPU = { 3: { cpu: 'x86', arch: 'ia32' }, 40: { cpu: 'ARM', arch: 'arm' }, 62: { cpu: 'x86', arch: 'x64' }, 183: { cpu: 'ARM', arch: 'arm64' } };
const BITS = { ia32: 32, arm: 32, x64: 64, arm64: 64 };

/** What a Linux program was made for: { bits, cpu, arch }, or null (not a Linux program, unreadable). */
function binaryInfo(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(20);
    if (fs.readSync(fd, b, 0, 20, 0) < 20 || b.readUInt32BE(0) !== 0x7f454c46) {return null;}
    const known = CPU[b[5] === 2 ? b.readUInt16BE(18) : b.readUInt16LE(18)];
    return known ? { bits: b[4] === 2 ? 64 : 32, ...known } : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {fs.closeSync(fd);}
  }
}

/** "this is a 32-bit ffmpeg on a 64-bit system", or null when the file fits this system (or can't tell). */
function mismatch(file, arch = process.arch) {
  const info = binaryInfo(file);
  if (!info || !BITS[arch] || info.arch === arch) {return null;}
  const here = Object.values(CPU).find((c) => c.arch === arch);
  if (info.cpu !== here.cpu) {return `it is made for ${info.cpu} processors, this computer has an ${here.cpu} one`;}
  return `this is a ${info.bits}-bit ffmpeg on a ${BITS[arch]}-bit system`;
}

const inContainer = () => ['/.dockerenv', '/run/.containerenv'].some((f) => fs.existsSync(f));

// The Homebridge project's own build, unpacked to /usr/local/bin/ffmpeg: what the official image does.
const INSTALL_ARM64 = 'sudo curl -Lf# https://github.com/homebridge/ffmpeg-for-homebridge/releases/latest/download/ffmpeg-alpine-aarch64.tar.gz | sudo tar xzf - -C / --no-same-owner';

/**
 * The command that installs a working ffmpeg, or null. Only where it is known to work (64-bit ARM
 * Linux such as a Raspberry Pi, not in a container, where it would be gone with the next update),
 * and only when a new file helps: not for a permission problem or a slow computer.
 * `tried` comes from probeFfmpeg.
 */
function installCommand(tried, { platform = process.platform, arch = process.arch, container = inContainer() } = {}) {
  if (platform !== 'linux' || arch !== 'arm64' || container) {return null;}
  return tried.every((t) => t.broken || t.why === NO_FILE) ? INSTALL_ARM64 : null;
}

module.exports = { NO_FILE, binaryInfo, mismatch, installCommand };
