#!/usr/bin/env node
'use strict';
// Renders the settings page with demo data (no Homebridge, no devices) for docs screenshots.
//
//   node scripts/ui-preview.js [out-dir]          writes <card>.html pages (one card each) + full.html
//   node scripts/ui-preview.js --shots            also screenshots them into docs/images/ with headless Chrome
//
// Chrome: set CHROME=/path/to/chrome if it isn't google-chrome-stable / chromium on PATH.
// Trimming needs ImageMagick (magick).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { installCommand } = require('../lib/camera/ffmpeg-fix');

const root = path.resolve(__dirname, '..');
const ui = path.join(root, 'homebridge-ui', 'public');
const args = process.argv.slice(2);
const shots = args.includes('--shots');
const out = path.resolve(args.find((a) => !a.startsWith('--')) || fs.mkdtempSync(path.join(os.tmpdir(), 'tapohub-ui-')));
fs.mkdirSync(out, { recursive: true });

function qrRows(text) {
  const q = path.join(root, 'node_modules', 'qrcode-terminal', 'vendor', 'QRCode');
  const QRCode = require(q);
  const ECL = require(path.join(q, 'QRErrorCorrectLevel'));
  const code = new QRCode(-1, ECL.M);
  code.addData(text);
  code.make();
  return code.modules.map((row) => row.map((m) => (m ? 1 : 0)).join(''));
}

// Demo data: example addresses and the Matter spec's example payload, nothing real.
const DEVICES = [
  { id: 'l1', name: 'Desk Light', model: 'L510', kind: 'bulb', status: 'ok', ip: '127.0.0.5', account: 'me@example.com', family: 'tapo' },
  { id: 'p1', name: 'Kettle', model: 'P110', kind: 'plug', can: ['led'], status: 'ok', ip: '127.0.0.2', account: 'me@example.com', family: 'tapo' },
  { id: 'p2', name: 'Washing Machine', model: 'P110', kind: 'plug', status: 'ok', ip: '127.0.0.7', account: 'me@example.com', family: 'tapo' },
  { id: 'p3', name: 'Desk Plug', model: 'P115', kind: 'plug', status: 'ok', ip: '127.0.0.8', account: 'partner@example.com', family: 'tapo' },
  { id: 'l2', name: 'Reading Lamp', model: 'L530', kind: 'bulb', effects: [{ id: 'L1', name: 'Party' }, { id: 'L2', name: 'Relax' }], status: 'ok', ip: '127.0.0.3', account: 'partner@example.com', family: 'tapo' },
  { id: 'h1', name: 'Hub', model: 'H110', kind: 'hub', can: ['led'], status: 'ok', ip: '127.0.0.4', account: 'me@example.com', family: 'tapo', children: [
    { id: 'c1', name: 'Front Door Button', model: 'S200B', kind: 'button', online: true },
    { id: 'c2', name: 'Bedside Dimmer', model: 'S200D', kind: 'button', online: true },
    { id: 'c3', name: 'Hallway Motion', model: 'T100', kind: 'motion', online: true },
    { id: 'c4', name: 'Garden Door', model: 'T110', kind: 'contact', online: true },
    { id: 'c5', name: 'Bathroom Climate', model: 'T315', kind: 'climate', online: true },
    { id: 'c6', name: 'Radiator', model: 'KE100', kind: 'valve', online: true, lowBattery: true, can: ['childLock'] },
    { id: 'c7', name: 'Living Room TV', model: 'TV', kind: 'remote', online: true, keys: ['POWER', 'VOL+', 'VOL-', 'MUTE', 'HDMI'].map((k) => ({ id: k, name: k })) },
  ] },
  { id: 'v1', name: 'Robot', model: 'RV30 Max', kind: 'vacuum', can: ['matter', 'emptyBin', 'findMe'], status: 'ok', ip: '127.0.0.21', account: 'me@example.com', family: 'tapo' },
  { id: 'k1', name: 'Front Lock', model: 'DL110', kind: 'lock', status: 'ok', ip: '127.0.0.22', account: 'me@example.com', family: 'tapo' },
  { id: 'g1', name: 'Garage', model: 'S110E', kind: 'switch', can: ['garage'], status: 'ok', ip: '127.0.0.23', account: 'me@example.com', family: 'tapo' },
  { id: 's1', name: 'Hall Module', model: 'S112', kind: 'switch', status: 'ok', ip: '127.0.0.11', account: 'me@example.com', family: 'tapo', relays: true, children: [
    { id: 's11', name: 'Hall Light', model: 'S112', kind: 'switch', relay: true, online: true, energy: true },
    { id: 's12', name: 'Porch Light', model: 'S112', kind: 'switch', relay: true, online: true, energy: true },
  ] },
  { id: 's2', name: 'Bedroom Module', model: 'S112', kind: 'switch', status: 'ok', ip: '127.0.0.12', account: 'me@example.com', family: 'tapo', relays: true, children: [
    { id: 's21', name: 'Bedroom Shutter', model: 'S112', kind: 'blind', relay: true, online: true, energy: false },
  ] },
];
const CONFIG = {
  platform: 'TapoHub', name: 'Tapo Hub',
  accounts: [{ name: 'Me', email: 'me@example.com', password: 'x' }, { name: 'Partner', email: 'partner@example.com', password: 'x' }],
  devices: [{ id: 'p3', matter: false }, { id: 'c7', keys: ['POWER', 'MUTE'] }, { id: 'g1', garage: 'c4' }],
  matterAllPlugs: true,
  matterFastLane: { enabled: true },
  buttons: [{ id: 'c2', turnButtons: true, rotate: { mode: 'level', step: 10, targets: [{ type: 'tapo', id: 'l1' }] } }],
  cameraAccounts: [{ name: 'Nursery', username: 'camuser', password: 'x' }],
  cameras: [{ mac: '00:00:5E:00:53:01', name: 'Nursery Cam' }],
  _bridge: { name: 'Tapo Hub', username: '0E:AA:BB:CC:DD:EE', port: 51900, matter: { enabled: true } },
};
const BRIDGE = { child: true, enabled: true, running: true, commissioned: false, bridgeName: 'Tapo Hub', manualPairingCode: '3497-011-2332', qr: qrRows('MT:Y.K9042C00KA0648G00'), apps: [] };
const CAMERAS = {
  cameras: [
    { ip: '127.0.0.9', port: 2020, mac: '00:00:5E:00:53:01', model: 'C200', firmware: '1.5.7 Build 260918', account: 'camuser', status: 'ok' },
    { ip: '127.0.0.10', port: 2020, model: 'C110', status: 'refused' },
  ],
  running: { ffmpeg: { path: 'ffmpeg', aacEld: true }, cameras: [{ mac: '00:00:5E:00:53:01', name: 'Nursery Cam', motion: true, recording: 'on', viewpoints: [{ id: '1', name: 'Door' }, { id: '2', name: 'Bed' }] }] },
};
const LANE = { state: 'running', paired: true, hubs: [{ name: 'Hub', buttons: [{ name: 'Front Door Button' }] }] };

// The Homebridge UI's look, close enough for screenshots (Bootstrap-like, purple primary).
const CSS = `
  body { font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #212529; margin: 0; padding: 12px; background: #fff; font-size: 16px; line-height: 1.5; }
  h5 { font-size: 1.25rem; font-weight: 500; }
  .btn { display: inline-block; font-size: .95rem; padding: .45rem 1rem; border-radius: .25rem; border: 0; text-transform: uppercase; cursor: pointer; background: #6c757d; color: #fff; }
  .btn-primary { background: #673ab7; } .btn-sm { padding: .3rem .7rem; font-size: .85rem; }
  .form-control { display: block; width: 100%; box-sizing: border-box; padding: .375rem .75rem; font-size: 1rem; border: 1px solid #ced4da; border-radius: .25rem; background: #fff; }
  select.form-control { appearance: auto; }
  input[type=checkbox] { accent-color: #0d6efd; width: 1rem; height: 1rem; vertical-align: -2px; }
  label { margin-bottom: 0; }
  .th-step { font-family: inherit; }
`;

// "No usable ffmpeg", as on a Raspberry Pi 5 with an old Homebridge image
const NO_FFMPEG = {
  ok: false,
  problem: 'No usable ffmpeg: /usr/local/bin/ffmpeg: it crashes when started (SIGSEGV): this is a 32-bit ffmpeg on a 64-bit system.',
  command: installCommand([], { platform: 'linux', arch: 'arm64', container: false }),
};

// devices that need something from the user, with the texts of the plugin itself
const { unsupportedReason, WRONG_LOGIN } = require('../lib/device');
const TROUBLE = [
  DEVICES[1],
  { id: 't1', name: 'Garden Plug', model: 'P115', kind: 'plug', status: 'login', error: WRONG_LOGIN, ip: '127.0.0.11', account: 'me@example.com', family: 'tapo' },
  { id: 't2', name: null, model: 'P100', kind: 'plug', status: 'unsupported', olderLogin: true, error: unsupportedReason({ protocol: 'aes', family: 'tapo', model: 'P100', type: 'SMART.TAPOPLUG' }), ip: '127.0.0.12', account: 'me@example.com', family: 'tapo' },
  { id: 't3', name: null, model: 'DL100', kind: 'lock', status: 'unsupported', error: unsupportedReason({ protocol: 'dlklap', family: 'tapo', model: 'DL100', type: 'SMART.TAPOLOCK' }), ip: '127.0.0.13', account: 'me@example.com', family: 'tapo' },
];

// open: names of device boxes to open
function page(only, { devices = DEVICES, ffmpeg = { ok: true, restart: false }, css = '', open = [] } = {}) {
  const stub = `
    window.homebridge = {
      getPluginConfig: async () => [${JSON.stringify(CONFIG)}],
      updatePluginConfig: async () => {}, hideSpinner() {}, showSpinner() {}, addEventListener() {},
      toast: { success() {}, error() {} },
      request: async (u) => ({
        '/discover': { devices: ${JSON.stringify(devices)} },
        '/matter/bridge': ${JSON.stringify(BRIDGE)},
        '/matter/status': ${JSON.stringify(LANE)},
        '/homekit/targets': { targets: [] },
        '/kasa/check': {},
        '/cameras/scan': ${JSON.stringify(CAMERAS)},
        '/cameras/ffmpeg': ${JSON.stringify(ffmpeg)},
      })[u] || {},
    };`;
  const hide = only ? `<style>body > *:not(#${only}):not(style):not(script) { display: none !important; } #${only} { margin: 0 !important; }</style>` : '';
  const body = fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace('<script src="app.js"></script>', '');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}${css}</style><script>${stub}</script>${hide}</head><body>${body}
<script>${fs.readFileSync(path.join(ui, 'app.js'), 'utf8')}</script>
<script>setTimeout(() => document.querySelectorAll('.th-flash').forEach((e) => e.classList.remove('th-flash')), 50);
setTimeout(() => document.querySelectorAll('#th-buttons .th-box, #th-cameras .th-box, #th-devices .th-box').forEach((b) => {
  if (${JSON.stringify(open)}.includes(b.querySelector('.th-box-title').textContent)) {b.querySelector('.th-box-btn').click();}
}), 300);</script></body></html>`;
}

// card element id -> screenshot name
const CARDS = { 'th-steps': 'settings-checklist', 'th-acc-card': 'settings-accounts', 'th-dev-card': 'settings', 'th-mp-card': 'settings-power', 'th-buttons-card': 'settings-buttons', 'th-ml-card': 'settings-fastlane', 'th-cam-card': 'settings-cameras' };
fs.writeFileSync(path.join(out, 'full.html'), page(null));
for (const [id, name] of Object.entries(CARDS)) {fs.writeFileSync(path.join(out, `${name}.html`), page(id, { open: ['Bedside Dimmer', 'Nursery Cam', 'Reading Lamp', 'Kettle'] }));}
// the ffmpeg help: only the top of the Cameras card
fs.writeFileSync(path.join(out, 'settings-ffmpeg.html'), page('th-cam-card', { ffmpeg: NO_FFMPEG, css: '#th-cam-card > *:not(h5):not(#th-ff) { display: none !important; }' }));
fs.writeFileSync(path.join(out, 'full-no-ffmpeg.html'), page(null, { ffmpeg: NO_FFMPEG }));
fs.writeFileSync(path.join(out, 'settings-login.html'), page('th-dev-card', { devices: TROUBLE }));
// what can be ticked per device
const pick = (id, ...children) => {const d = DEVICES.find((x) => x.id === id); return children.length ? { ...d, children: d.children.filter((c) => children.includes(c.id)) } : d;};
fs.writeFileSync(path.join(out, 'settings-options.html'), page('th-dev-card', { devices: [pick('l2'), pick('p1'), pick('h1', 'c6', 'c7'), pick('v1')], open: ['Reading Lamp', 'Kettle', 'Robot'] }));
fs.writeFileSync(path.join(out, 'full-trouble.html'), page(null, { devices: TROUBLE }));
console.log(`preview pages in ${out}`);

if (shots) {
  const chrome = process.env.CHROME || ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser'].find((c) => {
    try {execFileSync('which', [c], { stdio: 'ignore' }); return true;} catch {return false;}
  });
  if (!chrome) {throw new Error('no Chrome found: set CHROME=/path/to/chrome');}
  const images = path.join(root, 'docs', 'images');
  for (const name of [...Object.values(CARDS), 'settings-ffmpeg', 'settings-login', 'settings-options']) {
    const raw = path.join(out, `${name}-raw.png`);
    execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--window-size=768,2600', '--virtual-time-budget=4000', `--screenshot=${raw}`, `file://${path.join(out, `${name}.html`)}`], { stdio: 'ignore' });
    execFileSync('magick', [raw, '-trim', '-bordercolor', 'white', '-border', '2', path.join(images, `${name}.png`)]);
    console.log(`docs/images/${name}.png`);
  }
}
