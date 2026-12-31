'use strict';
// Homebridge's requirements (https://github.com/homebridge/plugins/blob/latest/CHECKS.md), as far as a test can see them.
// Their own checks run on every push: .github/workflows/homebridge-checks.yml
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const schema = require('../config.schema.json');
const { PLATFORM } = require('../platform');

test('Homebridge guidelines: package.json', () => {
  for (const s of ['preinstall', 'install', 'postinstall', 'preuninstall', 'postuninstall']) {assert.equal(pkg.scripts?.[s], undefined, `no ${s} script`);}
  for (const k of ['homebridge-plugin', 'supports-hap']) {assert.ok(pkg.keywords.includes(k), k);}
  assert.match(pkg.homepage, /^https:/);
  assert.match(pkg.bugs.url, /^https:\/\/github\.com\/.+\/issues$/);
  for (const v of ['22', '24', '26']) {assert.match(pkg.engines.node, new RegExp(`\\^${v}\\.`), `Node ${v}`);}
  assert.match(pkg.engines.homebridge, /\^2\./);
  for (const list of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
    for (const name of ['homebridge', 'hap-nodejs', '@homebridge/hap-nodejs']) {assert.ok(!(name in (pkg[list] || {})), `${name} is not in ${list}`);}
  }
});

test('Homebridge guidelines: config schema', () => {
  assert.deepEqual([schema.pluginAlias, schema.pluginType, schema.schema.type], [PLATFORM, 'platform', 'object']);
  assert.ok(schema.schema.properties.name);
  const look = (o, at) => {
    if (o === null || typeof o !== 'object') {return;}
    if (o.required !== undefined && !o.required?.type) { // (a field may itself be called "required")
      assert.ok(Array.isArray(o.required), `${at}: "required" is a list on the object, not true or false on a field`);
      for (const k of o.required) {assert.ok(o.properties?.[k], `${at}: required "${k}" exists`);}
    }
    for (const [k, v] of Object.entries(o)) {look(v, `${at}/${k}`);}
  };
  look(schema.schema, 'schema');
});

test('Homebridge guidelines: no telemetry, no shell, nothing written outside the storage folder', () => {
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : /\.js$/.test(f.name) && files.push(path.join(d, f.name))));
  ['lib', 'accessories', 'homebridge-ui'].forEach((d) => walk(path.join(root, d)));
  files.push(path.join(root, 'platform.js'), path.join(root, 'index.js'));
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8'), name = path.relative(root, f);
    assert.ok(!/\beval\(|new Function\(|\bexecSync\(|shell: *true|process\.exit\(/.test(s), `${name}: no eval, shell or process.exit`);
    assert.ok(!/\brequire\((?!'[^']+'\))/.test(s.replace(/\.require\(/g, '')), `${name}: no code chosen while running`);
    assert.ok(!/google-analytics|sentry|mixpanel|segment\.io|posthog/i.test(s), `${name}: no tracking`);
    assert.ok(!/(writeFile|mkdir|appendFile|createWriteStream)(Sync)?\(\s*['"`]\//.test(s), `${name}: no fixed path on the disk`);
  }
});
