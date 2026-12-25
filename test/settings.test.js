'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanSettings } = require('../lib/settings');

test('settings written by the settings page go through unchanged', () => {
  const good = {
    platform: 'TapoHub', name: 'Tapo Hub', accounts: [{ name: 'Me', email: 'me@example.com', password: 'pw' }], devices: [{ id: 'a', hidden: true }], pollSeconds: 3, sweep: false,
    buttons: [{ id: 'b', turnButtons: false, rotate: { mode: 'level', step: 10, targets: [{ type: 'tapo', id: 'l' }] } }, { id: 'c' }], hosts: ['192.0.2.1', { address: '192.0.2.2' }],
    cameraAccounts: [{ username: 'u', password: 'p' }], cameras: [{ mac: '00:00:5E:00:53:01' }], matterFastLane: { enabled: true }, ffmpegPath: '/usr/bin/ffmpeg', powerThreshold: 0.5,
  };
  const copy = JSON.parse(JSON.stringify(good));
  assert.deepEqual(cleanSettings(good), { config: copy, ignored: [] });
  assert.deepEqual(cleanSettings(undefined), { config: {}, ignored: [] });
});

test('settings that can\'t be used are left out and named, the rest stays', () => {
  const { config, ignored } = cleanSettings({
    accounts: 'x', devices: { a: 1 }, buttons: [null, { id: 'b', rotate: 5 }, { id: 'c', rotate: { mode: 'level', targets: [null, { type: 'tapo', id: 'l' }], target: 'x' } }],
    hosts: [null, 7, '', '192.0.2.1'], cameras: 5, cameraAccounts: null, pollSeconds: 'a', buttonPollMs: '500', powerThreshold: null, matterFastLane: 3, ffmpegPath: {}, sweep: false,
  });
  assert.deepEqual(config, { buttons: [{ id: 'b', rotate: undefined }, { id: 'c', rotate: { mode: 'level', targets: [{ type: 'tapo', id: 'l' }], target: undefined } }], hosts: ['192.0.2.1'], buttonPollMs: 500, sweep: false });
  assert.deepEqual(ignored, ['accounts', 'devices', 'buttons (1 of 3)', 'cameras', 'hosts (3 of 4)', 'pollSeconds', 'ffmpegPath', 'matterFastLane', 'buttons[0].rotate', 'buttons[1].rotate.target', 'buttons[1].rotate.targets']);
});
