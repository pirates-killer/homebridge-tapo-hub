'use strict';
// Loads matter.js from Homebridge's own install (Homebridge 2.x ships it), never a second copy:
// two copies of matter.js in one process have separate classes and fight over mDNS.
// Homebridge loads matter.js as ES modules, so we import the very same ESM files by URL.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** The `homebridge` package directory this process runs from, or null. */
function findHomebridgeDir({ argv = process.argv, main = require.main, from = __dirname } = {}) {
  const starts = [argv[1], main && main.filename].filter(Boolean);
  for (const s of starts) {
    let d;
    try {
      d = path.dirname(fs.realpathSync(s));
    } catch {
      continue;
    }
    for (;;) {
      if (readName(path.join(d, 'package.json')) === 'homebridge') {return d;}
      const up = path.dirname(d);
      if (up === d) {break;}
      d = up;
    }
  }
  // development / tests: the homebridge dev dependency next to this plugin
  return packageDir(from, 'homebridge');
}

function readName(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).name;
  } catch {
    return null;
  }
}

/** Directory of package `name` as seen from `fromDir` (normal node_modules lookup, upwards). */
function packageDir(fromDir, name) {
  let d = fromDir;
  for (;;) {
    const candidate = path.join(d, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) {return candidate;}
    const up = path.dirname(d);
    if (up === d) {return null;}
    d = up;
  }
}

/** Picks the ESM file from an `exports` target (conditions: node, import, default). */
function pickImport(target) {
  if (typeof target === 'string') {return target;}
  if (!target || typeof target !== 'object') {return null;}
  for (const k of ['node', 'import', 'default']) {
    if (k in target) {
      const r = pickImport(target[k]);
      if (r) {return r;}
    }
  }
  return null;
}

/** File path for `pkg/subpath` from the package's `exports` map (exact keys and `*` patterns). */
function esmEntry(pkgDir, subpath = '') {
  const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const key = subpath ? `./${subpath}` : '.';
  const exp = pj.exports;
  if (!exp) {return path.join(pkgDir, pj.module || pj.main || 'index.js');}
  let rel = null;
  if (exp[key]) {
    rel = pickImport(exp[key]);
  } else {
    for (const [k, v] of Object.entries(exp)) {
      const star = k.indexOf('*');
      if (star < 0) {continue;}
      const pre = k.slice(0, star), post = k.slice(star + 1);
      if (key.startsWith(pre) && key.endsWith(post) && key.length >= pre.length + post.length) {
        const mid = key.slice(pre.length, key.length - post.length);
        const t = pickImport(v);
        rel = t && t.replace('*', mid);
        break;
      }
    }
  }
  if (!rel) {throw new Error(`${pj.name} does not export ${key}`);}
  return path.join(pkgDir, rel);
}

/**
 * Imports the matter.js modules the fast lane needs from Homebridge's install.
 * Throws a readable error on Homebridge 1.x (no matter.js) or an unexpected layout.
 */
async function loadMatter(opts = {}) {
  const hbDir = opts.homebridgeDir || findHomebridgeDir();
  if (!hbDir) {throw new Error('could not find the Homebridge install');}
  const main = packageDir(hbDir, '@matter/main');
  const nodejs = packageDir(hbDir, '@matter/nodejs');
  if (!main || !nodejs) {throw new Error('this Homebridge has no Matter support (needs Homebridge 2.0 or newer)');}
  const imp = (dir, sub) => import(pathToFileURL(esmEntry(dir, sub)).href);
  await imp(nodejs, '');
  const [m, clusters, dimmable, acl, binding, types] = await Promise.all([
    imp(main, ''),
    imp(main, 'clusters'),
    imp(main, 'devices/dimmable-light'),
    imp(main, 'behaviors/access-control'),
    imp(main, 'behaviors/binding'),
    imp(main, 'types'),
  ]);
  const version = JSON.parse(fs.readFileSync(path.join(main, 'package.json'), 'utf8')).version;
  return { ...m, clusters, ...dimmable, ...acl, ...binding, types, version, homebridgeDir: hbDir };
}

module.exports = { loadMatter, findHomebridgeDir, packageDir, esmEntry, pickImport };
