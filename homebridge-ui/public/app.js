// Tapo Hub settings page. Owns the whole platform block: every change is a read-modify-write of
// the live config, so options this page doesn't show are kept.

(() => {
  const hb = window.homebridge;
  const $ = (id) => document.getElementById(id);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const DEFAULT = { platform: 'TapoHub', name: 'Tapo Hub', accounts: [], devices: [], buttons: [] };

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) {continue;}
      if (k === 'class') {el.className = v;}
      else if (k.startsWith('on')) {el.addEventListener(k.slice(2), v);}
      else if (k === 'value') {el.value = v;}
      else if (k === 'checked') {el.checked = Boolean(v);}
      else if (k === 'selected') {el.selected = Boolean(v);}
      else {el.setAttribute(k, v === true ? '' : v);}
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === undefined || kid === null || kid === false) {continue;}
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const clear = (el) => {while (el.firstChild) {el.removeChild(el.firstChild);} return el;};
  const result = (el, text, kind) => {el.textContent = text || ''; el.className = `th-result ${kind || ''}`;};
  const badge = (text, kind) => h('span', { class: `th-badge ${kind || ''}` }, text);

  const GUIDE_HELP = 'https://pirates-killer.github.io/homebridge-tapo-hub/#/guide/troubleshooting';

  let blocks = [];
  let cfg = clone(DEFAULT);
  let found = null; // last discovery result
  let targets = null; // HomeKit targets

  function use(block) {
    cfg = clone(block);
    cfg.platform = 'TapoHub';
    for (const k of ['accounts', 'devices', 'buttons', 'cameraAccounts', 'cameras']) {if (!Array.isArray(cfg[k])) {cfg[k] = [];}}
  }

  async function load() {
    blocks = await hb.getPluginConfig();
    use(blocks[0] || DEFAULT);
  }

  async function commit() {
    blocks = [cfg, ...blocks.slice(1)];
    await hb.updatePluginConfig(clone(blocks));
  }

  const accountLabel = (email) => {
    const a = cfg.accounts.find((x) => x.email === email);
    return a ? (a.name || a.email) : null;
  };
  const override = (id) => cfg.devices.find((d) => d.id === id);
  /** A yes/no option of one device; a device without options leaves the config. */
  function setOption(id, key, on) {
    let o = override(id);
    if (!o) {o = { id }; cfg.devices.push(o);}
    if (on) {o[key] = on;} else {delete o[key];}
    if (Object.keys(o).length === 1) {cfg.devices = cfg.devices.filter((d) => d !== o);}
    commit();
  }

  function setHidden(id, hidden) {
    setOption(id, 'hidden', hidden);
    if (found && found.devices.some((d) => d.relays && d.id === id)) {renderDevices();} // its relays follow
    renderMatterPlugs();
  }
  const buttonCfg = (id) => {
    let b = cfg.buttons.find((x) => x.id === id);
    if (!b) {b = { id }; cfg.buttons.push(b);}
    return b;
  };

  // ------------------------------------------------------------ one box per device
  // Closed: name, status and its settings in one line. Open: only the settings of this device.

  const boxOpen = new Map(); // key -> opened or closed by the user, kept when a list is drawn again
  const boxes = new Map(); // key -> { root, setOpen }

  /** o: key, title, sub (small text), badges, note (its settings in one line), side (always visible, right), body, open (at the start). */
  function deviceBox(o) {
    const id = `th-box-${o.key.replace(/[^\w-]/g, '_')}`;
    const title = h('span', { class: 'th-box-title' }, o.title);
    const note = h('span', { class: 'th-box-note' }, o.note);
    const btn = h('button', { type: 'button', class: 'th-box-btn', 'aria-controls': id, onclick: () => setOpen(!root.classList.contains('open')) },
      h('span', { class: 'th-chev', 'aria-hidden': 'true' }),
      h('span', { class: 'th-box-text' }, title, ' ', h('span', { class: 'th-box-sub' }, o.sub), note),
      h('span', { class: 'th-box-badges' }, o.badges));
    const body = h('div', { class: 'th-box-body', id }, o.body);
    const root = h('div', { class: 'th-box' }, h('div', { class: 'th-box-head' }, btn, o.side && h('div', { class: 'th-box-side' }, o.side)), body);
    const show = (on) => {
      root.classList.toggle('open', on);
      body.classList.toggle('th-hidden', !on);
      btn.setAttribute('aria-expanded', String(on));
    };
    const setOpen = (on) => {boxOpen.set(o.key, on); show(on);};
    show(boxOpen.has(o.key) ? boxOpen.get(o.key) : Boolean(o.open));
    boxes.set(o.key, { root, setOpen });
    return { root, setTitle: (t) => {title.textContent = t;}, setNote: (t) => {note.textContent = t;} };
  }

  const flash = (el) => {el.classList.remove('th-flash'); void el.offsetWidth; el.classList.add('th-flash');};

  /** A link to the settings of one device in another section. */
  const goTo = (label, key, section) => h('button', { type: 'button', class: 'th-link', onclick: () => {
    const b = boxes.get(key);
    const there = b && b.root.isConnected;
    if (there) {b.setOpen(true); flash(b.root);}
    (there ? b.root : $(section)).scrollIntoView({ behavior: 'smooth', block: 'start' });
  } }, label);
  const option = (input, label, hint) => h('label', { class: 'th-opt' }, input, h('span', {}, label, hint && h('span', { class: 'th-muted' }, hint)));

  // ------------------------------------------------------------ accounts

  /** The fields for a login only show while somebody adds one. Closing empties them, so no password stays behind. */
  function loginForm(prefix, fields) {
    const show = (open) => {
      $(`${prefix}-form`).classList.toggle('th-hidden', !open);
      $(`${prefix}-open`).classList.toggle('th-hidden', open);
      if (!open) {for (const f of fields) {$(`${prefix}-${f}`).value = '';}}
    };
    $(`${prefix}-open`).addEventListener('click', () => {
      result($(`${prefix}-result`), '');
      show(true);
      $(`${prefix}-${fields[0]}`).focus();
    });
    $(`${prefix}-cancel`).addEventListener('click', () => {
      result($(`${prefix}-result`), '');
      show(false);
    });
    return show;
  }
  const showAccountForm = loginForm('th-a', ['name', 'email', 'pass']);
  const showCameraForm = loginForm('th-c', ['name', 'user', 'pass']);

  function renderAccounts() {
    const t = clear($('th-accounts'));
    $('th-a-cancel').classList.toggle('th-hidden', !cfg.accounts.length);
    if (!cfg.accounts.length) {
      showAccountForm(true); // the first thing to do here
      t.append(h('tr', {}, h('td', { class: 'th-muted' }, 'No account yet. Add the one you use in the Tapo app.')));
      return;
    }
    t.append(h('tr', { class: 'th-head' }, h('th', {}, 'Label'), h('th', {}, 'E-mail'), h('th', {}, 'Devices'), h('th', {})));
    cfg.accounts.forEach((a, i) => {
      const n = found ? found.devices.filter((d) => d.account === a.email).length : null;
      t.append(h('tr', {},
        h('td', { class: 'th-name' }, a.name || '—'),
        h('td', { class: 'th-wide' }, a.email),
        h('td', {}, n === null ? h('span', { class: 'th-muted' }, 'press Find devices') : n ? badge(`${n} found`, 'ok') : badge('none found', 'warn')),
        h('td', { class: 'th-r' }, h('button', { class: 'btn btn-sm btn-outline-danger', onclick: async () => {
          cfg.accounts.splice(i, 1);
          await commit();
          renderAccounts();
        } }, 'Remove'))));
    });
    renderSteps();
  }

  $('th-a-add').addEventListener('click', async () => {
    const email = $('th-a-email').value.trim(), password = $('th-a-pass').value, name = $('th-a-name').value.trim();
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || !password) {
      return result($('th-a-result'), 'Enter the e-mail and password of the Tapo account.', 'bad');
    }
    if (cfg.accounts.some((a) => a.email.toLowerCase() === email.toLowerCase())) {
      return result($('th-a-result'), 'That account is already in the list.', 'bad');
    }
    cfg.accounts.push({ name: name || undefined, email, password });
    await commit();
    showAccountForm(false);
    result($('th-a-result'), 'Added. Press "Find devices" to check it.', 'ok');
    renderAccounts();
  });

  // ------------------------------------------------------------ devices

  const STATUS = {
    ok: () => badge('ready', 'ok'),
    'no-account': () => badge('owner\'s account missing', 'bad'),
    login: () => badge('login refused', 'bad'),
    camera: () => badge('camera'),
    unsupported: (d) => badge(d.olderLogin ? 'needs your OK' : 'not supported yet', 'warn'),
    error: (d) => badge(d.error || 'error', 'bad'),
  };
  const KIND = { plug: 'Plug', bulb: 'Light', 'kasa-bulb': 'Light (Kasa)', 'kasa-plug': 'Plug (Kasa)', 'kasa-camera': 'Camera (Kasa)', hub: 'Hub', camera: 'Camera', button: 'Button', 'button-h100': 'Button (needs an H100)', motion: 'Motion sensor', switch: 'Switch', contact: 'Contact sensor', leak: 'Water leak sensor', climate: 'Temperature + humidity', presence: 'Presence sensor', 'hub-switch': 'Switch', valve: 'Radiator valve', dimmer: 'Dimmer', vacuum: 'Vacuum', chime: 'Chime', remote: 'Infrared remote', lock: 'Door lock (shows its state)', light: 'Light', fan: 'Fan', blind: 'Roller shutter' };
  const CHILD_OK = ['button', 'motion', 'contact', 'leak', 'climate', 'presence', 'hub-switch', 'valve', 'remote', 'light', 'fan', 'plug', 'switch', 'blind'];

  function inHome(id, name, disabled) {
    return h('label', { class: 'th-inhome', title: 'Show in the Home app' }, 'In Home ', h('input', { type: 'checkbox', 'aria-label': `${name} in Home`, checked: !disabled && !override(id)?.hidden, disabled, onchange: (e) => setHidden(id, !e.target.checked) }));
  }

  /** Links to the other sections that have settings for this device. */
  function settingsOf(d) {
    if (d.kind === 'camera') {return goTo('Camera settings', `cam:${d.ip}`, 'th-cam-card');}
    if (d.kind === 'button') {return goTo('Button settings', `btn:${d.id}`, 'th-buttons-card');}
    return energyPlugs().some((x) => x.id === d.id) && goTo('Power in Apple Home', `power:${d.id}`, 'th-mp-card');
  }

  const VACUUM_AT = (n) => `inside ${n}, or next to it when it is a vacuum in Home`;

  /**
   * Optional switches: setting → [label, what it does] for this very device. `n` is its name, `d` what the server found out.
   * The words are those of the Tapo app. The page shows those the device can have (`can`).
   */
  const EXTRAS = {
    matter: (n) => ['Show as a vacuum (experimental)', `${n} becomes a real vacuum in the Home app, with start, pause and dock, instead of an on/off switch. It comes through Matter, which has to be on for this bridge (see Power in Apple Home), and is added to Home once with a code of its own, from the Homebridge log.`],
    led: (n) => ['Status LED', `Puts the small light on ${n} itself into “Status Lights”: one tile in Home that switches the small lights of all devices where this is ticked. ${n} itself stays as it is.`],
    childLock: (n) => ['Child Lock', `Adds the switch “Child Lock” inside ${n} in Home. On: the temperature can only be changed in an app, not on the valve.`],
    boost: (n, d) => ['Boost', `Adds the switch “Boost” inside ${n} in Home. On heats up quickly${d.boostMinutes ? ` for ${d.boostMinutes} minutes, the time set in the Tapo app` : ' for the time set in the Tapo app'}, then goes back to the temperature you had.`],
    emptyBin: (n) => ['Empty Bin', `Adds the button “Empty Bin” ${VACUUM_AT(n)}. The dock empties the dustbin, which is loud. Only for docks that can do this, while the vacuum is docked.`],
    findMe: (n) => ['Locate', `Adds the button “Locate” ${VACUUM_AT(n)}. The vacuum calls out, so you can find it.`],
    doorbell: (n) => ['Doorbell button', `Adds a button to Home that is pressed when somebody rings the doorbell connected to ${n}, for automations. No picture.`],
  };

  /** Options that are ticked one by one are a list of ids in the config; "all" (or true) is every one, also later ones. */
  const ticked = (list, id) => list === true || [].concat(list || []).some((x) => x === 'all' || String(x) === String(id));
  /** The list after one of `ids` was ticked or unticked; undefined when nothing is left. */
  function tick(list, ids, id, on) {
    const next = ids.filter((x) => (x === id ? on : ticked(list, x)));
    return next.length ? next : undefined;
  }

  /** The modes of a bulb (Party, Relax, or what they were renamed to), each with its own tick; a strip has the effect last chosen. */
  function effectOptions(d, n) {
    const ids = (d.effects || []).map((e) => e.id);
    return (d.effects || []).map((e) => {
      const [label, hint] = e.id !== 'effect'
        ? [e.name, `Adds the switch “${e.name}” inside ${n} in Home. On starts the ${e.name} mode of the bulb, off goes back to normal light.`]
        : e.chosen
          ? [`Effect: ${e.name}`, `Adds the switch “${e.name}” inside ${n} in Home. On starts this effect, off goes back to normal light. It is the one last chosen in the Tapo app: choose another one there and the switch follows.`]
          : ['Effect', `Adds a switch inside ${n} in Home that starts the effect last chosen in the Tapo app. None was chosen yet: start one there first.`];
      return option(h('input', { type: 'checkbox', checked: ticked(override(d.id)?.effects, e.id), onchange: (ev) => setOption(d.id, 'effects', tick(override(d.id)?.effects, ids, e.id, ev.target.checked)) }), label, hint);
    });
  }

  const extraOptions = (d) => {
    const n = d.name || d.model;
    return [effectOptions(d, n), Object.keys(EXTRAS).filter((key) => (d.can || []).includes(key)).map((key) => {
      const [label, hint] = EXTRAS[key](n, d);
      return option(h('input', { type: 'checkbox', checked: Boolean(override(d.id)?.[key]), onchange: (e) => setOption(d.id, key, e.target.checked) }), label, hint);
    })];
  };

  /** An S110E that presses the button of a garage door: which door sensor says whether the door is open? */
  function garageOption(d) {
    if (!(d.can || []).includes('garage')) {return null;}
    const sensors = found.devices.flatMap((x) => (x.kind === 'hub' ? x.children.filter((c) => c.kind === 'contact') : []));
    const now = override(d.id)?.garage || '';
    return h('label', { class: 'th-opt' }, h('span', {}, 'Garage door (experimental) with the sensor ',
      h('select', { class: 'form-control', 'aria-label': 'Door sensor', onchange: (e) => setOption(d.id, 'garage', e.target.value || false) },
        h('option', { value: '', selected: !now }, 'none: a switch'), sensors.map((c) => h('option', { value: c.id, selected: c.id === now }, c.name))),
      h('span', { class: 'th-muted' }, sensors.length ? `${d.name || d.model} becomes a garage door in Home, with open and close. It only moves when the sensor says where the door is, and not again within 30 seconds after it was told to open. Nobody has confirmed this on a real door yet: try it while you can see the door.` : 'Needs a door sensor (T110) on a hub, at the garage door.')));
  }

  /** The keys of an infrared remote (H110). */
  function keyOptions(c) {
    if (!c.keys || !c.keys.length) {return null;}
    const chosen = () => override(c.id)?.keys || [];
    return h('details', { class: 'th-keys' }, h('summary', {}, `Keys in Home (${chosen().length} of ${c.keys.length})`),
      h('div', { class: 'th-muted' }, `Each key you tick is a button inside ${c.name} in Home. It sends that key once.`),
      c.keys.map((k) => h('label', { class: 'th-key' }, h('input', { type: 'checkbox', checked: chosen().includes(k.id), onchange: (e) => {
        const next = chosen().filter((x) => x !== k.id).concat(e.target.checked ? [k.id] : []);
        setOption(c.id, 'keys', next.length ? next : false);
      } }), ` ${k.name}`)));
  }

  function childRow(d, c) {
    const known = CHILD_OK.includes(c.kind);
    return h('div', { class: 'th-child' },
      h('div', { class: 'th-child-text' }, h('b', {}, c.name), ' ', h('span', { class: 'th-muted' }, `${KIND[c.kind] || c.kind} · ${c.model}`), known && [' ', settingsOf(c)], extraOptions(c), keyOptions(c)),
      h('div', {}, known ? badge(c.online ? 'ready' : 'offline', c.online ? 'ok' : 'warn') : badge('not supported yet', 'warn'), c.lowBattery ? badge('low battery', 'warn') : null),
      inHome(c.id, c.name, !known || (d.relays && Boolean(override(d.id)?.hidden))));
  }

  function renderDevices() {
    const t = clear($('th-devices'));
    if (!found) {return;}
    $('th-dev-count').textContent = String(found.devices.length);
    for (const d of found.devices) {
      const ok = d.status === 'ok';
      const name = d.name || d.model;
      const children = d.children || [];
      const why = d.error && ['login', 'unsupported'].includes(d.status) ? d.error.charAt(0).toUpperCase() + d.error.slice(1) : '';
      const account = d.protocol === 'xor' ? 'no login needed' : accountLabel(d.account) || (d.kind === 'camera' ? 'maybe shared with you' : 'not in the list');
      const inside = d.relays ? 'relay' : 'device';
      t.append(deviceBox({
        key: `dev:${d.id}`,
        title: name,
        sub: `${KIND[d.kind] || d.kind} · ${d.model}`,
        note: children.length ? `${children.length} ${inside}${children.length > 1 ? 's' : ''} ${d.relays ? 'in it' : 'on it'}` : null,
        badges: (STATUS[d.status] || STATUS.error)(d),
        side: d.kind !== 'hub' && d.kind !== 'camera' && inHome(d.id, name, !ok),
        open: Boolean(why) || children.length > 0,
        body: [
          why && h('div', { class: 'th-why' }, /\.$/.test(why) ? why : `${why}.`, ' ', h('a', { href: GUIDE_HELP, target: '_blank', rel: 'noopener' }, 'More help')),
          why && d.olderLogin && option(h('input', { type: 'checkbox', checked: Boolean(override(d.id)?.olderLogin), onchange: (e) => setOption(d.id, 'olderLogin', e.target.checked) }), 'Allow the older login',
            'This device gets your TP-Link password without proving first that it is real, so do this only in a network you trust. Then press Find again.'),
          children.map((c) => childRow(d, c)),
          ok && d.kind === 'hub' && option(h('input', { type: 'checkbox', checked: Boolean(override(d.id)?.alarm), onchange: (e) => setOption(d.id, 'alarm', e.target.checked) }), 'Siren',
            `Adds the switch “${name} Alarm” to Home. On sounds the siren of this hub, off stops it. It is loud.`),
          ok && extraOptions(d),
          ok && garageOption(d),
          h('div', { class: 'th-facts' }, h('span', {}, 'Address ', h('b', {}, d.ip)), h('span', {}, 'Account ', h('b', {}, account)), (ok || d.kind === 'camera') && settingsOf(d)),
        ],
      }).root);
    }
    const missing = found.devices.filter((d) => d.status === 'no-account').length;
    if (missing) {
      result($('th-find-result'), `${missing} device(s) belong to an account that isn't in the list: add that account in step 1 (for example a partner who shared them with you).`, 'bad');
    }
  }

  // ------------------------------------------------------------ Matter plugs (power in Apple Home)

  let bridgeInfo = null; // from /matter/bridge: Matter on/off, pairing code, connected apps
  let laneState = null;
  const energyPlugs = () => (found ? found.devices : []).filter((d) => d.status === 'ok' && !override(d.id)?.hidden)
    .flatMap((d) => (d.relays ? d.children.filter((c) => c.energy) : d.kind === 'plug' || d.energy ? [d] : []))
    .filter((d) => !override(d.id)?.hidden);
  const wantsMatter = (id) => {
    const o = override(id);
    return o && o.matter !== undefined ? Boolean(o.matter) : Boolean(cfg.matterAllPlugs);
  };

  function setMatter(id, on) {
    let o = override(id);
    if (!o) {o = { id }; cfg.devices.push(o);}
    if (on === Boolean(cfg.matterAllPlugs)) {delete o.matter;} else {o.matter = on;}
    if (Object.keys(o).length === 1) {cfg.devices = cfg.devices.filter((y) => y !== o);}
  }

  function qrSvg(rows) {
    const n = rows.length;
    const q = 2;
    let d = '';
    rows.forEach((row, y) => [...row].forEach((c, x) => {if (c === '1') {d += `M${x + q} ${y + q}h1v1h-1z`;}}));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${n + 2 * q} ${n + 2 * q}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000');
    svg.append(path);
    return svg;
  }

  function renderMatterPlugs() {
    const plugs = energyPlugs();
    $('th-mp-card').classList.toggle('th-hidden', !plugs.length && !cfg.matterAllPlugs);
    $('th-mp-all').checked = Boolean(cfg.matterAllPlugs);
    const t = clear($('th-mp-list'));
    for (const d of plugs) {
      const row = h('tr', {},
        h('td', { class: 'th-name' }, d.name || d.model),
        h('td', { class: 'th-muted' }, d.model),
        h('td', { class: 'th-r' }, h('label', { style: 'margin:0' }, h('input', { type: 'checkbox', checked: wantsMatter(d.id), onchange: (e) => {
          setMatter(d.id, e.target.checked);
          commit();
          renderMatterPlugs();
        } }), ' show power')));
      boxes.set(`power:${d.id}`, { root: row, setOpen() {} });
      t.append(row);
    }
    renderBridge();
    renderSteps();
  }

  /** The Matter pairing of the bridge, next to the heading: needed for the plugs. */
  function bridgeBadge() {
    const b = bridgeInfo || {};
    const m = cfg._bridge && cfg._bridge.matter;
    if (cfg._bridge ? !(m && m.enabled !== false) : !b.enabled) {return badge('Matter is off');}
    if (!b.running || !b.enabled) {return badge(b.commissioned ? 'paired, not running' : 'restart needed', 'warn');}
    return b.commissioned ? badge(`✓ paired${b.apps && b.apps.length ? ` with ${b.apps.join(', ')}` : ''}`, 'ok') : badge('not paired yet', 'warn');
  }

  function renderBridge() {
    const box = clear($('th-mp-bridge'));
    clear($('th-mp-state')).append(bridgeBadge());
    const anyWanted = cfg.matterAllPlugs || energyPlugs().some((d) => wantsMatter(d.id));
    if (!anyWanted) {
      box.append(h('div', { class: 'th-muted' }, 'Tick a plug (or all of them) to start.'));
      return;
    }
    const b = bridgeInfo || {};
    const bridge = cfg._bridge;
    const onInConfig = bridge ? Boolean(bridge.matter && bridge.matter.enabled !== false) : b.enabled;
    if (!bridge && !b.enabled) {
      box.append(h('div', { class: 'th-result bad' }, 'This plugin runs on the main Homebridge bridge. Turn on Matter for it in Homebridge (Settings → Matter), restart, then come back here. Running Tapo Hub as a child bridge makes this one click.'));
      return;
    }
    if (!onInConfig) {
      box.append(h('div', { class: 'th-pair' },
        h('button', { class: 'btn btn-primary', onclick: () => {
          cfg._bridge.matter = { ...(cfg._bridge.matter || {}), enabled: true };
          commit();
          renderMatterPlugs();
        } }, 'Turn on Matter for the Tapo Hub bridge'),
        h('span', { class: 'th-muted' }, 'One time. Homebridge then gives this bridge a Matter code for Apple Home.')));
      return;
    }
    if (!b.running || !b.enabled) {
      box.append(h('div', { class: 'th-result' }, h('b', {}, 'Next: press Save, then restart the Tapo Hub bridge. '), 'The Apple Home code appears here after the restart.'));
      return;
    }
    if (b.commissioned) {
      const apps = b.apps && b.apps.length ? b.apps.join(', ') : 'a Matter app';
      box.append(h('div', { class: 'th-result ok' }, `✓ In ${apps} through Matter. Ticked plugs appear there after Save + restart (no new pairing).`));
      return;
    }
    box.append(
      h('div', {}, h('b', {}, 'Last step: add the bridge to Apple Home once')),
      h('div', { class: 'th-pair' },
        b.qr ? h('div', { class: 'th-qr' }, qrSvg(b.qr)) : null,
        h('div', {},
          h('ol', { class: 'th-ol' },
            h('li', {}, 'Home app → + → Add Accessory'),
            h('li', {}, 'Scan this code, or tap ', h('i', {}, 'More options…'), ' and type:')),
          h('div', { class: 'th-code' }, b.manualPairingCode || '—'),
          h('div', { class: 'th-muted', style: 'margin-top:.3rem' }, 'If Apple Home warns about an uncertified accessory, tap Add Anyway.'))),
      h('div', { class: 'th-muted' }, 'This page notices when it is done.'));
  }

  let bridgeTimer = null;
  async function pollBridge() {
    clearTimeout(bridgeTimer);
    try {
      bridgeInfo = await hb.request('/matter/bridge');
    } catch {}
    renderBridge();
    renderSteps();
    const waiting = bridgeInfo && bridgeInfo.running && !bridgeInfo.commissioned;
    bridgeTimer = setTimeout(pollBridge, waiting ? 3000 : 15000);
  }


  // ------------------------------------------------------------ cameras

  let camFound = null; // last /cameras/scan
  const camOverride = (mac) => cfg.cameras.find((c) => c.mac === mac);
  function setCam(mac, patch) {
    let o = camOverride(mac);
    if (!o) {o = { mac }; cfg.cameras.push(o);}
    for (const [k, v] of Object.entries(patch)) {if (v === undefined) {delete o[k];} else {o[k] = v;}}
    if (Object.keys(o).length === 1) {cfg.cameras = cfg.cameras.filter((c) => c !== o);}
    commit();
  }

  function renderCamAccounts() {
    const t = clear($('th-cam-accounts'));
    if (!cfg.cameraAccounts.length) {
      t.append(h('tr', {}, h('td', { class: 'th-muted' }, 'No Camera Account yet.')));
      return;
    }
    t.append(h('tr', { class: 'th-head' }, h('th', {}, 'Label'), h('th', {}, 'Camera Account'), h('th', {}, 'Cameras'), h('th', {})));
    cfg.cameraAccounts.forEach((a, i) => {
      const n = camFound ? camFound.cameras.filter((c) => c.account === a.username).length : null;
      t.append(h('tr', {},
        h('td', { class: 'th-name' }, a.name || '—'),
        h('td', { class: 'th-wide' }, a.username),
        h('td', {}, n === null ? h('span', { class: 'th-muted' }, 'press Find cameras') : n ? badge(`${n} found`, 'ok') : badge('none found', 'warn')),
        h('td', { class: 'th-r' }, h('button', { class: 'btn btn-sm btn-outline-danger', onclick: async () => {
          cfg.cameraAccounts.splice(i, 1);
          await commit();
          renderCamAccounts();
          checkFfmpeg();
        } }, 'Remove'))));
    });
  }

  $('th-c-add').addEventListener('click', async () => {
    const username = $('th-c-user').value.trim(), password = $('th-c-pass').value, name = $('th-c-name').value.trim();
    if (!username || !password) {return result($('th-c-result'), 'Enter the Camera Account user name and password.', 'bad');}
    if (cfg.cameraAccounts.some((a) => a.username === username)) {return result($('th-c-result'), 'That Camera Account is already in the list.', 'bad');}
    cfg.cameraAccounts.push({ name: name || undefined, username, password });
    await commit();
    showCameraForm(false);
    result($('th-c-result'), 'Added. Press "Find cameras" to check it.', 'ok');
    renderCamAccounts();
    renderSteps();
    checkFfmpeg();
  });

  // ffmpeg: tested when the page opens (only with a Camera Account: nothing else needs it)
  let ff = null; // last /cameras/ffmpeg: { ok, restart } or { ok: false, problem, command }
  let ffRun = 0;
  async function checkFfmpeg() {
    const run = ++ffRun;
    const res = cfg.cameraAccounts.length ? await hb.request('/cameras/ffmpeg', { path: cfg.ffmpegPath }).catch(() => null) : null;
    if (run !== ffRun) {return;} // a newer check is on its way
    ff = res;
    renderFfmpeg();
    renderCameras();
    renderSteps();
  }

  function renderFfmpeg() {
    const box = clear($('th-ff'));
    if (!ff || (ff.ok && !ff.restart)) {return;}
    if (ff.ok) {
      box.append(h('div', { class: 'th-alert ok' }, h('b', {}, 'ffmpeg works now.'), ' Restart this bridge, then live view, snapshots and recording are ready.'));
      return;
    }
    const again = h('button', { class: 'btn btn-sm btn-outline-primary', onclick: async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Checking…';
      await checkFfmpeg();
    } }, 'Check again');
    box.append(h('div', { class: 'th-alert' },
      h('b', {}, 'Cameras have no video yet: ffmpeg doesn\'t work here.'),
      h('p', {}, ff.problem),
      ff.command ? [
        h('div', {}, 'To fix it, run this in the Homebridge terminal (Homebridge menu → Terminal), then press ', h('b', {}, 'Check again'), ':'),
        h('div', { class: 'th-cmd', id: 'th-ff-cmd' }, ff.command),
        h('button', { class: 'btn btn-sm btn-primary', style: 'margin-right:.5rem', onclick: copyCommand }, 'Copy command'),
      ] : h('p', {}, 'How to fix it: see the ', h('a', { href: GUIDE_HELP, target: '_blank', rel: 'noopener' }, 'guide'), '.'),
      again));
  }

  // Homebridge is mostly opened over plain http, where browsers have no navigator.clipboard
  async function copyCommand(e) {
    const btn = e.target;
    let ok = false;
    try {
      await navigator.clipboard.writeText(ff.command);
      ok = true;
    } catch {
      const t = h('textarea', { style: 'position:fixed;opacity:0', readonly: true, value: ff.command });
      document.body.append(t);
      t.select();
      try {ok = document.execCommand('copy');} catch {}
      t.remove();
    }
    if (!ok) {window.getSelection().selectAllChildren($('th-ff-cmd'));}
    btn.textContent = ok ? 'Copied' : 'Selected: press Ctrl+C';
    setTimeout(() => {btn.textContent = 'Copy command';}, 2500);
  }

  /** The badge for a camera the plugin can sign in to: only "ready" when there is video too. */
  function readyBadge() {
    if (ff && !ff.ok) {return badge('no video: ffmpeg problem', 'bad');}
    return ff && ff.restart ? badge('restart this bridge', 'warn') : badge('ready', 'ok');
  }

  const CAM_STATUS = {
    ok: () => readyBadge(),
    refused: () => badge('Camera Account not accepted', 'bad'),
    'needs-account': () => badge('add its Camera Account above', 'warn'),
    error: (c) => badge(c.error || 'error', 'bad'),
  };

  const STREAMS = { auto: 'HD or SD: automatic', hd: 'Always HD (1080p)', sd: 'Always SD (720p, less data)' };
  // key, label, on without a choice, explanation
  const CAM_OPTIONS = [
    ['motion', 'Motion', true, 'A motion sensor in Home, for notifications and automations.'],
    ['audio', 'Sound', true, 'Sound in the live view and in recordings.'],
    ['recording', 'Recording', true, 'HomeKit Secure Video. Turn it on in the Home app too (camera → Recording Options).'],
    // these need the TP-Link account that owns the camera, not only its Camera Account
    ['privacy', 'Privacy Mode (experimental)', false, (n) => `Adds the switch “${n} Privacy” to Home. On covers the lens: no picture, no motion, no recording.`],
    ['light', 'Floodlight or spotlight (experimental)', false, (n) => `Adds the light “${n} Light” to Home, for cameras with a lamp.`],
    ['siren', 'Siren (experimental)', false, (n) => `Adds the switch “${n} Siren” to Home. On sounds the siren of the camera, off stops it. It is loud.`],
    ['tracking', 'Auto Tracking (experimental)', false, (n) => `Adds the switch “${n} Auto Tracking” to Home. On: the camera turns to follow what moves. For cameras that can turn.`],
  ];

  /** Options that are ticked one by one: [setting, id, label, explanation]. The viewpoints are known once the camera has told them. */
  const camParts = (running, n) => [
    ...(running && running.viewpoints && running.viewpoints.length
      ? running.viewpoints.map((p) => ['positions', p.id, `Viewpoint: ${p.name}`, `Adds the button “${p.name}” to “${n} Viewpoints” in Home. The camera turns there.`])
      : [['positions', 'all', 'Viewpoints', `Adds “${n} Viewpoints” to Home, with a button for each viewpoint saved in the Tapo app. The camera turns there. Save and restart this bridge: after that you can choose them here one by one.`]]),
    ['homeSettings', 'statusLight', 'Status LED', `The small light on ${n} itself. Not a switch: a setting of the camera in the Home app (open the camera → its settings). Needs Recording.`],
    ['homeSettings', 'nightVision', 'Night Vision', 'Seeing in the dark, automatic or off. Not a switch: a setting of the camera in the Home app, like the Status LED. Needs Recording.'],
  ];

  function cameraBox(c) {
    const own = () => (c.mac && camOverride(c.mac)) || {};
    const o = own();
    const running = (camFound.running.cameras || []).find((r) => r.mac === c.mac);
    const ok = c.status === 'ok';
    const h265 = ok && running && running.h265;
    const plain = (running && running.name) || `Tapo ${c.model}`;
    const value = (key, def) => (own()[key] === undefined ? def : own()[key]);
    const parts = camParts(running, o.name || plain);
    const idsOf = (key) => parts.filter(([k]) => k === key).map(([, id]) => id);
    // before the viewpoints are known there is one tick for all of them
    const partOn = ([key, id]) => (id === 'all' ? Boolean(own()[key] && own()[key].length !== 0) : ticked(own()[key], id));
    const note = () => (ok ? [...CAM_OPTIONS.filter(([key, , def]) => value(key, def)).map(([, label]) => label), ...parts.filter(partOn).map(([, , label]) => label), STREAMS[value('stream', 'auto')]].join(' · ') : null);
    const set = (patch) => {setCam(c.mac, patch); box.setNote(note()); box.setTitle(own().name || plain);};
    const picture = h('div', {});
    const acc = cfg.cameraAccounts.find((a) => a.username === c.account);
    const stream = h('select', { class: 'form-control', onchange: (e) => set({ stream: e.target.value === 'auto' ? undefined : e.target.value }) },
      Object.entries(STREAMS).map(([v, label]) => h('option', { value: v, selected: v === value('stream', 'auto') }, label)));
    const box = deviceBox({
      key: `cam:${c.ip}`,
      title: o.name || plain,
      sub: c.model,
      note: note(),
      badges: [h265 ? badge('no video: H.265', 'bad') : (CAM_STATUS[c.status] || CAM_STATUS.error)(c),
        running && running.motion ? badge('motion now', 'warn') : null,
        running && running.recording === 'on' ? badge('recording on', 'ok') : null],
      side: ok && h('label', { class: 'th-inhome', title: 'Show in the Home app' }, 'In Home ', h('input', { type: 'checkbox', 'aria-label': `${o.name || plain} in Home`, checked: !o.hidden, onchange: (e) => set({ hidden: e.target.checked ? undefined : true }) })),
      open: camFound.cameras.length === 1,
      body: [
        h265 && h('div', { class: 'th-why' }, 'Apple Home needs H.264: choose a lower video quality for this camera in the Tapo app.'),
        !ok && h('div', { class: 'th-why' }, c.status === 'error' ? 'This camera answered with an error. Its settings appear here once it works.' : 'Its settings appear here once a Camera Account for it is in the list above.'),
        ok && [
          h('div', { class: 'th-row' },
            field('Name', h('input', { class: 'form-control', placeholder: plain, value: o.name || '', onchange: (e) => set({ name: e.target.value.trim() || undefined }) }), true),
            field('Picture quality', stream, true)),
          h('div', { class: 'th-opts' }, CAM_OPTIONS.map(([key, label, def, hint]) => option(
            h('input', { type: 'checkbox', checked: value(key, def), onchange: (e) => set({ [key]: e.target.checked === def ? undefined : e.target.checked }) }), label, typeof hint === 'function' ? hint(o.name || plain) : hint)),
          parts.map(([key, id, label, hint]) => option(h('input', { type: 'checkbox', checked: partOn([key, id]), onchange: (e) => set({ [key]: tick(own()[key], idsOf(key), id, e.target.checked) }) }), label, hint))),
          h('div', { class: 'th-muted' }, 'Everything from Privacy Mode down needs the TP-Link account that ', h('b', {}, 'owns'), ' the camera (step 1), with Third-Party Compatibility on in the Tapo app of that account. What a camera doesn\'t have, the log says.'),
          running && running.recording === 'off' && h('div', { class: 'th-why' }, 'Recording is off in the Home app: camera → Recording Options. Option missing there? Restart the iPhone.'),
          acc && h('div', { style: 'margin-top:.5rem' }, h('button', { class: 'btn btn-sm btn-outline-primary', onclick: (e) => showPicture(e.target, picture, c.ip, acc) }, 'Show picture'), picture),
        ],
        h('div', { class: 'th-facts' }, h('span', {}, 'Address ', h('b', {}, c.ip)), c.firmware && h('span', {}, 'Firmware ', h('b', {}, c.firmware.split(' ')[0])), ok && acc && h('span', {}, 'Camera Account ', h('b', {}, acc.name || acc.username))),
      ],
    });
    return box.root;
  }

  function renderCameras() {
    const t = clear($('th-cameras'));
    if (!camFound) {return;}
    if (!camFound.cameras.length) {
      t.append(h('div', { class: 'th-muted' }, 'No Tapo camera answered. Cameras show up once they are on the same network (ONVIF is on by default).'));
      return;
    }
    for (const c of camFound.cameras) {t.append(cameraBox(c));}
  }

  async function showPicture(btn, box, ip, account) {
    btn.disabled = true;
    clear(box).append(h('span', { class: 'th-muted' }, 'Getting a picture…'));
    try {
      const r = await hb.request('/cameras/snapshot', { ip, account });
      clear(box).append(h('img', { src: `data:image/jpeg;base64,${r.jpeg}`, alt: 'camera picture', style: 'max-width:100%;border-radius:.5rem;margin-top:.5rem' }));
    } catch (err) {
      clear(box).append(h('span', { class: 'th-result bad' }, err.message || String(err)));
    } finally {
      btn.disabled = false;
    }
  }

  $('th-cam-find').addEventListener('click', async () => {
    const btn = $('th-cam-find');
    btn.disabled = true;
    $('th-cam-state').textContent = 'Looking… (a few seconds)';
    result($('th-cam-find-result'), '');
    try {
      camFound = await hb.request('/cameras/scan', { accounts: cfg.cameraAccounts });
      renderCamAccounts();
      renderCameras();
      renderSteps();
    } catch (err) {
      result($('th-cam-find-result'), err.message || String(err), 'bad');
    } finally {
      $('th-cam-state').textContent = '';
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------ setup checklist

  function renderSteps() {
    const plugs = energyPlugs();
    const hasDial = Boolean(found && found.devices.some((d) => (d.children || []).some((c) => c.kind === 'button')));
    $('th-ml-card').classList.toggle('th-hidden', !hasDial && !(cfg.matterFastLane && cfg.matterFastLane.enabled));
    const powerWanted = cfg.matterAllPlugs || plugs.some((d) => wantsMatter(d.id));
    const steps = [
      { id: 'th-s-accounts', label: 'Account', done: cfg.accounts.length > 0 },
      { id: 'th-s-devices', label: 'Devices', done: Boolean(found && found.devices.some((d) => d.status === 'ok')) },
      { id: 'th-s-power', label: 'Power in Apple Home', optional: true, skip: !plugs.length, done: powerWanted && bridgeInfo && bridgeInfo.commissioned },
      { id: 'th-s-buttons', label: 'Buttons', optional: true, skip: !(found && found.devices.some((d) => (d.children || []).some((c) => c.kind === 'button'))), done: cfg.buttons.length > 0 },
      { id: 'th-s-lane', label: 'Faster dial', optional: true, skip: !hasDial, done: laneState === 'running' },
      { id: 'th-s-cameras', label: 'Cameras', optional: true, skip: !(cfg.cameraAccounts.length || (camFound && camFound.cameras.length)), done: Boolean(camFound && camFound.cameras.some((c) => c.status === 'ok') && !(ff && (!ff.ok || ff.restart))) },
    ];
    const next = steps.find((x) => !x.done && !x.skip);
    const box = clear($('th-steps'));
    steps.forEach((x, i) => {
      if (x.skip) {return;}
      box.append(h('button', { type: 'button', class: `th-step ${x.done ? 'done' : ''} ${x === next ? 'next' : ''}`, title: x.optional ? 'optional' : '',
        onclick: () => $(x.id).scrollIntoView({ behavior: 'smooth', block: 'start' }) },
      h('span', { class: 'th-dot' }, x.done ? '✓' : String(i + 1)), x.label, x.optional && !x.done ? h('span', { class: 'th-muted' }, '(optional)') : null));
    });
  }

  $('th-find').addEventListener('click', async () => {
    const btn = $('th-find');
    btn.disabled = true;
    $('th-find-state').textContent = 'Looking… (about 5 seconds)';
    result($('th-find-result'), '');
    try {
      found = await hb.request('/discover', { accounts: cfg.accounts, sweep: cfg.sweep !== false, hosts: cfg.hosts || [], olderLogin: cfg.devices.filter((d) => d.olderLogin).map((d) => d.id) });
      $('th-find-state').textContent = '';
      if (!found.devices.length) {result($('th-find-result'), 'Nothing answered. Is Homebridge on the same network as your Tapo devices?', 'bad');}
      renderAccounts();
      renderDevices();
      renderMatterPlugs();
      renderButtons();
      renderSteps();
    } catch (err) {
      $('th-find-state').textContent = '';
      result($('th-find-result'), err.message || String(err), 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------ buttons

  const targetKey = (t) => !t ? '' : t.type === 'tapo' ? `tapo:${t.id}` : `hk:${t.bridge}:${t.aid}:${t.iid}`;

  async function loadTargets() {
    if (targets) {return targets;}
    try {
      const r = await hb.request('/homekit/targets', { configPath: cfg.homebridgeConfigPath });
      targets = r.targets || [];
      if (r.errors && r.errors.length) {console.warn('HomeKit targets:', r.errors);}
    } catch (err) {
      targets = [];
      console.warn(err);
    }
    return targets;
  }

  // A dropdown of things the dial can drive. only = 'bool' lists just switches (for press mode).
  function targetSelect(current, only, placeholder, onChange, exclude) {
    const sel = h('select', { class: 'form-control' });
    const cur = targetKey(current);
    sel.append(h('option', { value: '' }, placeholder));
    const lights = found.devices.filter((d) => d.status === 'ok' && !override(d.id)?.hidden
      && (d.kind.includes('bulb') || (['dimmer', 'plug', 'kasa-plug', 'switch'].includes(d.kind) && !d.relays))); // a box of relays has no on/off of its own
    const g1 = h('optgroup', { label: 'Tapo / Kasa (direct, fastest)' });
    for (const d of lights) {
      const t = { type: 'tapo', id: d.id, label: d.name };
      const what = only === 'bool' ? 'switch on' : /bulb|dimmer/.test(d.kind) ? 'brightness' : 'on/off';
      if (exclude && exclude.has(targetKey(t)) && targetKey(t) !== cur) {continue;}
      g1.append(h('option', { value: targetKey(t), selected: targetKey(t) === cur }, `${d.name} — ${what}`));
    }
    sel.append(g1);
    const hk = (targets || []).filter((t) => only !== 'bool' || t.kind === 'bool');
    const g2 = h('optgroup', { label: 'Any accessory on this Homebridge' });
    for (const t of hk) {
      const tt = { type: 'homekit', ...t };
      if (exclude && exclude.has(targetKey(tt)) && targetKey(tt) !== cur) {continue;}
      const label = `${t.service}${t.service !== t.accessory ? ` (${t.accessory})` : ''} — ${t.characteristic} · ${t.bridgeName}`;
      g2.append(h('option', { value: targetKey(tt), selected: targetKey(tt) === cur }, label));
    }
    if (!hk.length) {g2.append(h('option', { disabled: true }, 'none found (Homebridge insecure mode off?)'));}
    sel.append(g2);
    sel.addEventListener('change', () => {
      const v = sel.value;
      let target = null;
      if (v.startsWith('tapo:')) {
        const d = lights.find((x) => `tapo:${x.id}` === v);
        target = { type: 'tapo', id: d.id, label: d.name };
      } else if (v.startsWith('hk:')) {
        const t = hk.find((x) => targetKey({ type: 'homekit', ...x }) === v);
        target = { type: 'homekit', bridge: t.bridge, aid: t.aid, iid: t.iid, onIid: t.onIid, kind: t.kind, char: t.char, min: t.min, max: t.max, step: t.step, label: `${t.service} ${t.characteristic}` };
      }
      onChange(target);
    });
    return sel;
  }

  const asList = (x) => !x ? [] : (Array.isArray(x) ? x : [x]).filter(Boolean);

  // An iOS-automation-style list: every chosen accessory on its own row (change or remove it),
  // plus an "Add…" dropdown. onChange gets the new list.
  function targetList(list, only, onChange) {
    const box = h('div', { class: 'th-tlist' });
    const keys = new Set(list.map(targetKey));
    list.forEach((t, i) => {
      box.append(h('div', { class: 'th-trow' },
        targetSelect(t, only, 'Choose…', (nt) => {
          const next = list.slice();
          if (nt) {next[i] = nt;} else {next.splice(i, 1);}
          onChange(next);
        }, keys),
        h('button', { class: 'btn btn-sm btn-outline-danger th-x', title: 'Remove', 'aria-label': 'Remove', onclick: () => {
          onChange(list.filter((_, j) => j !== i));
        } }, '✕')));
    });
    box.append(h('div', { class: 'th-trow' }, targetSelect(null, only, list.length ? '+ Add another…' : '+ Add…', (nt) => {
      if (nt) {onChange([...list, nt]);}
    }, keys)));
    return box;
  }

  const field = (label, el, grow) => h('div', { class: `th-field${grow ? ' th-grow' : ''}` }, h('label', {}, label), el);

  /** What the dial does, in one line. */
  function dialNote(b) {
    const r = b.rotate || {};
    const names = (...lists) => [...new Set(lists.flatMap(asList).map((t) => (t.type === 'tapo' && found.devices.find((d) => d.id === t.id)?.name) || t.label || 'an accessory'))].join(' + ');
    if (r.mode === 'press') {
      const n = names(r.right, r.left);
      return n ? `Dial: presses ${n}` : 'Dial: nothing chosen yet';
    }
    if (r.mode === 'level' || r.target || asList(r.targets).length) {
      const n = names(r.targets, r.target);
      return n ? `Dial: dims or adjusts ${n}` : 'Dial: nothing chosen yet';
    }
    return b.turnButtons === false ? 'Dial: not used' : 'Dial: Turn right / Turn left in Home';
  }

  function dialEditor(b, changed) {
    const box = h('div', {});
    const r = () => (b.rotate = b.rotate || {});
    const setList = (key) => (list) => {
      if (list.length) {r()[key] = list;} else {delete r()[key];}
      if (key === 'targets') {delete r().target;} // older single-target form, now part of the list
      commit();
      draw();
    };
    function draw() {
      clear(box);
      changed();
      const mode = !b.rotate ? '' : b.rotate.mode === 'press' ? 'press' : (b.rotate.target || asList(b.rotate.targets).length || b.rotate.mode === 'level') ? 'level' : '';
      const modeSel = h('select', { class: 'form-control', onchange: (e) => {
        const m = e.target.value;
        if (!m) {delete b.rotate;} else {r().mode = m;}
        commit();
        draw();
      } },
      h('option', { value: '', selected: mode === '' }, 'Nothing extra (use the Turn buttons in Home automations)'),
      h('option', { value: 'level', selected: mode === 'level' }, 'Dim / adjust something, step by step'),
      h('option', { value: 'press', selected: mode === 'press' }, 'Press a switch for every notch (e.g. an IR "Brighter" / "Dimmer")'));
      box.append(h('div', { class: 'th-row', style: 'margin-top:.5rem' }, field('Turning the dial', modeSel, true)));
      if (mode === 'level') {
        const step = h('input', { type: 'number', min: 1, max: 50, class: 'form-control', style: 'width:6rem', value: b.rotate.step || 10,
          onchange: (e) => {r().step = Number(e.target.value) || 10; commit();} });
        const offAtMin = h('input', { type: 'checkbox', checked: b.rotate.offAtMin !== false,
          onchange: (e) => {r().offAtMin = e.target.checked; commit();} });
        const smooth = h('input', { type: 'checkbox', checked: b.rotate.smooth !== false,
          onchange: (e) => {if (e.target.checked) {delete r().smooth;} else {r().smooth = false;} commit();} });
        const list = [...asList(b.rotate.targets), ...asList(b.rotate.target).filter((t) => !asList(b.rotate.targets).some((x) => targetKey(x) === targetKey(t)))];
        box.append(h('div', { class: 'th-row', style: 'margin-top:.5rem' },
          field('Controls (all of these move together)', targetList(list, 'any', setList('targets')), true)),
        h('div', { class: 'th-row', style: 'margin-top:.5rem' },
          field('Change per notch (%)', step),
          h('div', { class: 'th-field' }, h('label', {}, offAtMin, ' Turning left at the bottom switches off')),
          h('div', { class: 'th-field' }, h('label', {}, smooth, ' Smooth (fade between steps)'))));
      } else if (mode === 'press') {
        box.append(h('div', { class: 'th-row', style: 'margin-top:.5rem' },
          field('Each notch right presses', targetList(asList(b.rotate.right), 'bool', setList('right')), true),
          field('Each notch left presses', targetList(asList(b.rotate.left), 'bool', setList('left')), true)));
      }
    }
    draw();
    return box;
  }

  let watching = null;
  async function renderButtons() {
    const box = clear($('th-buttons'));
    const buttons = [];
    for (const d of found.devices) {
      for (const c of d.children || []) {if (c.kind === 'button') {buttons.push({ hub: d, c });}}
    }
    $('th-buttons-card').classList.toggle('th-hidden', !buttons.length);
    if (!buttons.length) {return;}
    await loadTargets();
    clear(box); // a second search can end while the first one waits
    for (const { hub, c } of buttons) {
      const b = buttonCfg(c.id);
      const events = h('div', { class: 'th-events th-muted' }, 'Press "Test" and use the button.');
      const test = h('button', { class: 'btn btn-sm btn-secondary th-test', 'data-hub': hub.id, onclick: async () => {
        const label = (id) => document.querySelectorAll('.th-test').forEach((x) => {x.textContent = x.dataset.hub === id ? 'Stop test' : 'Test';});
        if (watching === hub.id) {
          await hb.request('/watch/stop');
          watching = null;
          label(null);
          return;
        }
        await hb.request('/watch/start', { hubId: hub.id, accounts: cfg.accounts });
        watching = hub.id;
        label(hub.id);
        events.textContent = 'Listening… press, double-press or turn the button.';
      } }, watching === hub.id ? 'Stop test' : 'Test');
      const part = (title, ...kids) => h('div', { class: 'th-part' }, h('h6', {}, title), kids);
      const body = h('div', {});
      const item = deviceBox({ key: `btn:${c.id}`, title: c.name, sub: c.model, note: dialNote(b), badges: c.online ? null : badge('offline', 'warn'), open: buttons.length === 1, body });
      item.root.dataset.child = c.id;
      const changed = () => item.setNote(dialNote(b));
      body.append(
        part('In the Home app', option(h('input', { type: 'checkbox', checked: b.turnButtons !== false, onchange: (e) => {
          if (e.target.checked) {delete b.turnButtons;} else {b.turnButtons = false;}
          commit();
          changed();
        } }), 'Show "Turn right" / "Turn left" as buttons', 'Single and double press are always there.')),
        part('Done by the plugin', dialEditor(b, changed)),
        part('Try it', test, events));
      box.append(item.root);
    }
  }

  hb.addEventListener('button', (ev) => {
    const card = document.querySelector(`[data-child="${CSS.escape(ev.data.childId)}"]`);
    if (!card) {return;}
    const box = card.querySelector('.th-events');
    const text = ev.data.type === 'single' ? 'single press' : ev.data.type === 'double' ? 'double press'
      : ev.data.type === 'rotate' ? `turned ${ev.data.degrees > 0 ? 'right' : 'left'} ${Math.abs(ev.data.degrees)}°` : ev.data.type;
    if (box.classList.contains('th-muted')) {box.textContent = ''; box.classList.remove('th-muted');}
    box.prepend(h('div', {}, `${new Date(ev.data.at).toLocaleTimeString()}  ${text}`));
    flash(card);
  });

  // ------------------------------------------------------------ kasa-python move

  async function checkKasa() {
    let k;
    try {
      k = await hb.request('/kasa/check');
    } catch {
      return;
    }
    if (!k.found) {return;}
    $('th-kasa').classList.remove('th-hidden');
    $('th-kasa-text').textContent = k.childBridge
      ? `homebridge-kasa-python is set up on its own bridge ("${k.bridgeName}"). Tapo Hub can take that bridge over: your devices keep their rooms, scenes and automations in the Home app${k.hasLogin ? ', and your Tapo login is copied over' : ''}. A backup of your config is kept.`
      : 'homebridge-kasa-python runs on the main bridge. Moving works, but the Home app will see the devices as new: rooms and automations for them must be set again. Tip: put kasa-python on a child bridge first (Homebridge UI → kasa-python → Bridge Settings), restart, then come back here.';
    $('th-kasa-move').addEventListener('click', async () => {
      $('th-kasa-move').disabled = true;
      try {
        const r = await hb.request('/kasa/move');
        use(r.block);
        await commit();
        renderAccounts();
        result($('th-kasa-result'), 'Done. Press Save, then restart Homebridge. You can uninstall homebridge-kasa-python afterwards. Backup: ' + r.backup, 'ok');
      } catch (err) {
        $('th-kasa-move').disabled = false;
        result($('th-kasa-result'), err.message || String(err), 'bad');
      }
    });
  }

  // ------------------------------------------------------------ advanced

  function bindNumber(id, key, def) {
    const el = $(id);
    el.value = cfg[key] ?? def;
    el.addEventListener('change', () => {
      const v = Number(el.value);
      if (!Number.isFinite(v) || v === def) {delete cfg[key];} else {cfg[key] = v;}
      commit();
    });
  }

  // ------------------------------------------------------------ Matter fast lane

  async function initFastLane() {
    const tidy = () => {
      const o = cfg.matterFastLane;
      if (o && !o.enabled && !o.port) {delete cfg.matterFastLane;}
    };
    // codes are one-off and now go straight to the running bridge: drop an old saved one
    if (cfg.matterFastLane && cfg.matterFastLane.pairingCode) {
      delete cfg.matterFastLane.pairingCode;
      tidy();
      commit();
    }
    $('th-ml-on').checked = Boolean(cfg.matterFastLane && cfg.matterFastLane.enabled);
    $('th-ml-on').addEventListener('change', (e) => {
      if (e.target.checked) {(cfg.matterFastLane = cfg.matterFastLane || {}).enabled = true;} else if (cfg.matterFastLane) {delete cfg.matterFastLane.enabled;}
      tidy();
      commit();
      renderLane();
    });
    $('th-ml-pair').addEventListener('click', async () => {
      const code = $('th-ml-code').value.replace(/[^0-9]/g, '');
      $('th-ml-pair').disabled = true;
      try {
        const r = await hb.request('/matter/pair', { code });
        if (!r.ok) {
          result($('th-ml-status'), r.error, 'bad');
          return;
        }
        $('th-ml-code').value = '';
        result($('th-ml-status'), 'Pairing with the hub… (up to a minute)', '');
        pollFastLane(true);
      } finally {
        $('th-ml-pair').disabled = false;
      }
    });
    pollFastLane(false);
  }

  let laneTimer = null;
  let lane = {}; // last /matter/status

  /** [badge, its colour, what it means and what to do, is there a pairing code to enter] for the state of the fast lane. */
  function laneView() {
    const on = Boolean(cfg.matterFastLane && cfg.matterFastLane.enabled);
    const hubs = lane.hubs || [];
    const buttons = hubs.flatMap((x) => (x.buttons || []).map((b) => b.name));
    const paired = Boolean(lane.paired || hubs.length);
    const hub = hubs.length ? hubs.map((x) => x.name).join(', ') : 'the hub';
    const live = Boolean(lane.state) && lane.state !== 'stopped';
    if (!on) {
      return live ? ['on until the restart', 'warn', 'Press Save and restart the Tapo Hub bridge to turn it off.']
        : ['off', '', `Turns arrive the usual way, 1–3 seconds late.${paired ? ' The pairing with the hub is kept: tick it, save and restart to use it again.' : ''}`];
    }
    if (!live) {
      return [paired ? 'paired, not running' : 'not running yet', 'warn', `Press Save and restart the Tapo Hub bridge.${paired ? ' It is paired with the hub already, there is no new code to enter.' : ' After that, pair it with the hub here.'}`];
    }
    const problem = lane.error ? ` Last problem: ${lane.error}` : '';
    switch (lane.state) {
      case 'running':
        return buttons.length
          ? ['✓ paired', 'ok', `Paired with ${hub}: ${buttons.join(', ')} ${buttons.length === 1 ? 'sends its' : 'send their'} turns directly. Nothing left to do.${problem}`, true]
          : ['paired, no dial found', 'warn', `Paired with ${hub}, but it shares no dial button over Matter (an S200B does). Turns arrive the usual way.${problem}`, true];
      case 'unpaired': return ['not paired yet', 'warn', `One step left: pair it with the hub. Enter the code of the hub below and press Pair now.${problem}`, true];
      case 'pairing': return ['pairing…', '', 'Pairing with the hub… (up to a minute)'];
      case 'starting': return ['starting…', '', paired ? 'Paired with the hub, connecting to it…' : 'Starting…'];
      default: return paired
        ? ['paired, not working', 'bad', `Paired with the hub, but: ${lane.error || lane.state}. Turns arrive the usual way until it works again.`]
        : ['not working', 'bad', `${lane.error || lane.state}. Turns arrive the usual way.`];
    }
  }

  function renderLane() {
    const [name, colour, text, code] = laneView();
    clear($('th-ml-state')).append(badge(name, colour));
    result($('th-ml-status'), text, lane.error && colour !== '' ? 'bad' : colour === 'ok' ? 'ok' : '');
    const box = $('th-ml-pairbox');
    box.classList.toggle('th-hidden', !code);
    if (box.dataset.state !== name) { // open while there is something to do, but never closed under somebody's fingers
      box.dataset.state = name;
      box.open = lane.state === 'unpaired';
      $('th-ml-pairtitle').textContent = lane.state === 'unpaired' ? 'Pair with the hub' : 'Pair again, or with another hub';
    }
  }

  async function pollFastLane(fast) {
    clearTimeout(laneTimer);
    lane = await hb.request('/matter/status').catch(() => null) || {};
    if (lane.state !== laneState) {
      laneState = lane.state;
      renderSteps();
    }
    renderLane();
    laneTimer = setTimeout(() => pollFastLane(fast && lane.state === 'pairing'), fast ? 2000 : 10000);
  }

  (async () => {
    await load();
    initFastLane();
    renderAccounts();
    $('th-mp-all').addEventListener('change', (e) => {
      if (e.target.checked) {cfg.matterAllPlugs = true;} else {delete cfg.matterAllPlugs;}
      // per-plug choices that now equal the default are dropped
      for (const o of cfg.devices) {if (o.matter === Boolean(cfg.matterAllPlugs)) {delete o.matter;}}
      cfg.devices = cfg.devices.filter((o) => Object.keys(o).length > 1);
      commit();
      renderMatterPlugs();
    });
    renderSteps();
    pollBridge();
    bindNumber('th-poll', 'pollSeconds', 3);
    bindNumber('th-bpoll', 'buttonPollMs', 400);
    bindNumber('th-power', 'powerThreshold', 2);
    $('th-ffmpeg').value = cfg.ffmpegPath || '';
    $('th-ffmpeg').addEventListener('change', (e) => {
      const v = e.target.value.trim();
      if (v) {cfg.ffmpegPath = v;} else {delete cfg.ffmpegPath;}
      commit();
      checkFfmpeg();
    });
    $('th-sweep').checked = cfg.sweep !== false;
    $('th-sweep').addEventListener('change', (e) => {if (e.target.checked) {delete cfg.sweep;} else {cfg.sweep = false;} commit();});
    if (!blocks[0]) {await commit();}
    checkKasa();
    if (cfg.accounts.length) {$('th-find').click();}
    renderCamAccounts();
    if (cfg.cameraAccounts.length) {$('th-cam-find').click(); checkFfmpeg();}
    hb.hideSpinner();
  })();
})();
