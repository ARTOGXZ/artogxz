'use strict';
/* global pai, $, el, toast */
// Settings → Devices (main.js, lib/devices): find projectors, TVs and lights on this network,
// add them (pairing where the device needs it), try them, rename and remove them.

const PAIR_HELP = {
  pjlink: 'Projectors with a network port. If it has a PJLink password, enter it. On some projectors, turn on "PJLink" or "Network control" in the network menu first.',
  android: 'Android TV, Google TV and Android projectors (XGIMI, Nebula, Dangbei…). First turn on Developer options (Settings → About → press Build 7 times), then "Network debugging" or "ADB over network". The first command shows "Allow debugging?" on the screen: choose Always allow.',
  samsung: 'Samsung TVs from 2016 on. The first command shows "Allow Aeva?" on the TV: choose Allow.',
  roku: 'Roku TVs and players. Turn on Settings → System → Advanced system settings → Control by mobile apps → Network access: Permissive (or Default).',
  hue: 'Press the round button on the Hue bridge, then press Add within 30 seconds.',
  wiz: 'WiZ bulbs work as they are.',
  yeelight: 'Turn on "LAN Control" for the light in the Yeelight app.',
  govee: 'Turn on "LAN Control" for the light in the Govee Home app (not every Govee light has it).',
};

let devState = { devices: [], kinds: [], found: null, searching: false, adding: null, appsFor: null, apps: null };

async function renderDevicesPage() {
  const body = $('#devices-body');
  if (!body) return;
  const r = await pai.devices('list');
  devState.devices = r.devices;
  devState.kinds = r.kinds;
  body.replaceChildren();

  // Your devices
  body.append(el('p', 'group-title', 'Your devices'));
  const g = el('div', 'group');
  if (!devState.devices.length) g.append(el('div', 'cell', 'None yet.'));
  for (const d of devState.devices) {
    const row = el('div', 'cell tpl-row');
    const lab = el('span', 'label');
    lab.append(el('span', null, d.name), el('span', 'sub', `${d.label} · ${d.host}`));
    const tryBtn = el('button', 'pill', 'Try');
    tryBtn.onclick = async () => {
      tryBtn.disabled = true;
      const res = await pai.devices('try', d.id, 'status');
      tryBtn.disabled = false;
      toast(`${d.name}: ${res.message}`, res.ok ? 'ok' : 'error', 6000);
    };
    const rename = el('button', 'pill', 'Rename');
    // Inline: the name becomes a field with Save (Electron has no prompt()).
    rename.onclick = () => {
      const input = el('input', 'field bare');
      input.value = d.name;
      input.maxLength = 40;
      const save = el('button', 'pill', 'Save');
      const doSave = async () => {
        const res = await pai.devices('rename', d.id, input.value);
        if (res.error) toast(res.error, 'error'); else renderDevicesPage();
      };
      save.onclick = doSave;
      input.onkeydown = (e) => { if (e.key === 'Enter') doSave(); if (e.key === 'Escape') renderDevicesPage(); };
      row.replaceChildren(input, save);
      input.focus();
    };
    const del = el('button', 'pill danger-text', 'Remove');
    del.onclick = async () => { if (window.confirm(`Remove ${d.name}? Aeva won't control it any more.`)) { await pai.devices('remove', d.id); renderDevicesPage(); } };
    row.append(lab, tryBtn, rename, del);
    g.append(row);
    // Android devices: install an APK from this computer, see and remove installed apps.
    if (d.kind === 'android') {
      const more = el('div', 'cell tpl-row');
      const apk = el('button', 'pill', 'Install an app (APK)…');
      apk.onclick = async () => {
        apk.disabled = true;
        apk.textContent = 'Installing…';
        const r = await pai.devices('installApk', d.id);
        apk.disabled = false;
        apk.textContent = 'Install an app (APK)…';
        if (r.error) toast(r.error, 'error', 9000); else if (r.ok) toast(r.message, 'ok', 5000);
      };
      const appsBtn = el('button', 'pill', devState.appsFor === d.id ? 'Hide apps' : 'Installed apps');
      appsBtn.onclick = async () => {
        if (devState.appsFor === d.id) { devState.appsFor = null; devState.apps = null; renderDevicesPage(); return; }
        appsBtn.disabled = true;
        const r = await pai.devices('apps', d.id);
        if (r.error) { toast(r.error, 'error', 8000); appsBtn.disabled = false; return; }
        devState.appsFor = d.id;
        devState.apps = r.apps;
        renderDevicesPage();
      };
      more.append(el('span', 'label sub', 'Apps on this device'), apk, appsBtn);
      g.append(more);
      if (devState.appsFor === d.id && devState.apps) {
        if (!devState.apps.length) g.append(el('div', 'cell', 'No apps installed besides the device\'s own.'));
        for (const pkg of devState.apps) {
          const r = el('div', 'cell tpl-row');
          const rm = el('button', 'pill danger-text', 'Remove');
          rm.onclick = async () => {
            const res = await pai.devices('uninstall', d.id, pkg);
            if (res.error) toast(res.error, 'error', 8000);
            else if (res.ok) { devState.apps = devState.apps.filter((x) => x !== pkg); toast(`Removed ${pkg}`, 'ok', 3000); renderDevicesPage(); }
          };
          r.append(el('span', 'label sub', pkg), rm);
          g.append(r);
        }
      }
    }
  }
  body.append(g);
  if (devState.devices.length) body.append(el('p', 'footnote', 'Say for example: "Aeva, turn on the projector", "switch the TV to HDMI 2", "dim the lights to 30%", "make the bedroom lights warm", "open YouTube on the TV". Commands need "Let Aeva do things on this computer" on (Settings → Answers).'));

  // Find
  const g2 = el('div', 'group');
  const find = el('button', 'cell accent');
  find.append(el('span', 'label', devState.searching ? 'Looking on this network…' : 'Find devices on this network'));
  find.disabled = devState.searching;
  find.onclick = async () => {
    devState.searching = true;
    renderDevicesPage();
    try { devState.found = await pai.devices('discover'); } catch (e) { toast(e.message, 'error'); devState.found = []; }
    devState.searching = false;
    renderDevicesPage();
  };
  g2.append(find);
  body.append(el('p', 'group-title', 'Add'), g2);
  if (devState.found) {
    const g3 = el('div', 'group');
    if (!devState.found.length) g3.append(el('div', 'cell', 'Nothing found. Android TVs and many projectors don\'t announce themselves: add them by address below.'));
    for (const f of devState.found) {
      const row = el('div', 'cell tpl-row');
      const lab = el('span', 'label');
      lab.append(el('span', null, f.name), el('span', 'sub', `${f.label} · ${f.host}`));
      const add = el('button', 'pill', 'Add');
      add.onclick = () => { devState.adding = { kind: f.kind, host: f.host, port: f.port, name: f.name }; renderDevicesPage(); };
      row.append(lab, add);
      g3.append(row);
    }
    body.append(g3);
  }

  // Add by address (or finish adding a found one)
  const a = devState.adding || { kind: 'pjlink', host: '', name: '' };
  const g4 = el('div', 'group');
  const field = (label, node) => { const c = el('label', 'cell stack'); c.append(el('span', 'label', label), node); return c; };
  const kind = el('select', 'field');
  for (const k of devState.kinds) { const o = el('option', null, k.label); o.value = k.kind; kind.append(o); }
  kind.value = a.kind;
  const host = el('input', 'field bare');
  host.value = a.host || '';
  host.placeholder = '192.168.1.40';
  const name = el('input', 'field bare');
  name.value = a.name || '';
  name.placeholder = 'For example: Projector, Living room TV, Bedroom lights';
  const port = el('input', 'field bare');
  port.inputMode = 'numeric';
  port.placeholder = 'Leave empty for the usual one';
  if (a.port) port.value = String(a.port);
  const pw = el('input', 'field bare');
  pw.type = 'password';
  pw.placeholder = 'Only if the projector has one';
  const pwCell = field('PJLink password', pw);
  const help = el('p', 'footnote');
  const update = () => { pwCell.hidden = kind.value !== 'pjlink'; help.textContent = PAIR_HELP[kind.value] || ''; };
  kind.onchange = update;
  g4.append(field('Kind', kind), field('Address on your network', host), field('Name', name), pwCell, field('Port (optional)', port));
  const addBtn = el('button', 'cell accent');
  addBtn.append(el('span', 'label', 'Add'));
  addBtn.onclick = async () => {
    addBtn.disabled = true;
    const res = await pai.devices('add', { kind: kind.value, host: host.value, port: port.value.trim() ? Number(port.value) : undefined, name: name.value, password: pw.value });
    addBtn.disabled = false;
    if (res.error) { toast(res.error, 'error', 9000); return; }
    toast(`Added ${res.device.name}. Press Try to check it.`, 'ok', 4000);
    devState.adding = null;
    devState.found = devState.found ? devState.found.filter((f) => !(f.kind === res.device.kind && f.host === res.device.host)) : null;
    renderDevicesPage();
  };
  const g5 = el('div', 'group');
  g5.append(addBtn);
  body.append(el('p', 'group-title', devState.adding ? `Add ${a.name}` : 'Add by address'), g4, help, g5);
  update();
  body.append(el('p', 'footnote', 'Aeva controls only devices added here, only at addresses on your own network (192.168…, 10…, 172.16–31…), and only with the commands each kind has: power, input, volume, remote keys, opening apps, brightness and colour. She can\'t install anything on a device or change its firmware. Pairing keys are stored encrypted on this drive for this computer; on another computer a TV asks again. '
    + 'On a Mac, macOS asks once whether Aeva may find devices on the local network: choose Allow.'));
}

Object.assign(window, { renderDevicesPage });
