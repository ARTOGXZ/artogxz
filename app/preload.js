'use strict';
// The only bridge between the page and the app. The page never touches Node directly.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const VAULT_CALLS = new Set(['state', 'create', 'unlock', 'recover', 'lock', 'changePassword', 'overview', 'read', 'openExternal',
  'export', 'remove', 'forget', 'addFiles', 'addPaths', 'newFolder', 'attach', 'archive']);

const ACCOUNT_CALLS = new Set(['get', 'gmailConnect', 'gmailDisconnect', 'gcalClient', 'gcalSignIn', 'gcalDisconnect']);

const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, payload) => cb(payload));

contextBridge.exposeInMainWorld('pai', {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: on('state'),
  onMode: on('mode'),
  onCollapse: on('collapse'),
  onShortcut: on('shortcut'),
  onChat: on('chat:event'),
  setMode: (mode) => ipcRenderer.send('win:mode', mode),
  dragStart: (x, y) => ipcRenderer.send('win:dragStart', { x, y }),
  dragMove: (x, y) => ipcRenderer.send('win:dragMove', { x, y }),
  dragEnd: () => ipcRenderer.send('win:dragEnd'),
  clickThrough: (on) => ipcRenderer.send('win:clickThrough', on),
  send: (id, history, thinking, wake, template, voice, skill, direct) => ipcRenderer.send('chat:send', { id, history, thinking, wake: Boolean(wake), template: template || null, voice: Boolean(voice), skill: skill || null, direct: Boolean(direct) }),
  skills: (name, arg) => (['list', 'save', 'remove', 'reset'].includes(name) ? ipcRenderer.invoke(`skills:${name}`, arg) : Promise.resolve(null)),
  decideDraft: (id, save) => ipcRenderer.invoke('drafts:decide', id, Boolean(save)),
  devices: (name, ...args) => (['list', 'discover', 'add', 'rename', 'password', 'remove', 'try', 'installApk', 'apps', 'uninstall'].includes(name) ? ipcRenderer.invoke(`devices:${name}`, ...args) : Promise.resolve(null)),
  backup: (name) => (['info', 'choose', 'now', 'show', 'off'].includes(name) ? ipcRenderer.invoke(`backup:${name}`) : Promise.resolve(null)),
  selfTest: (fromWindow) => ipcRenderer.invoke('selftest:run', fromWindow || {}),
  onSelfTestProgress: (cb) => ipcRenderer.on('selftest:progress', (_e, m) => cb(m)),
  copySelfTest: (text) => ipcRenderer.invoke('selftest:copy', text),
  openSelfTestReport: () => ipcRenderer.invoke('selftest:openReport'),
  templates: (name, arg) => (['list', 'save', 'remove', 'reset'].includes(name) ? ipcRenderer.invoke(`templates:${name}`, arg) : Promise.resolve(null)),
  notes: (name, arg) => (['start', 'add', 'finish'].includes(name) ? ipcRenderer.invoke(`notes:${name}`, arg) : Promise.resolve(null)),
  onWake: on('wake'),
  onTimer: on('timer'),
  transcribe: (samples) => ipcRenderer.invoke('stt:transcribe', samples),
  wakeAudio: (samples, at) => ipcRenderer.send('wake:audio', { samples, at }),
  wakeReset: () => ipcRenderer.send('wake:reset'),
  stop: (id) => ipcRenderer.send('chat:stop', id),
  loadChat: () => ipcRenderer.invoke('chat:load'),
  saveChat: (history) => ipcRenderer.invoke('chat:save', history),
  captureScreen: () => ipcRenderer.invoke('screen:capture'),
  showPoints: (req) => ipcRenderer.invoke('points:show', req),
  hidePoints: () => ipcRenderer.send('points:hide'),
  refreshLive: () => ipcRenderer.invoke('live:refresh'),
  searchPlace: (query) => ipcRenderer.invoke('live:search', query),
  setLocation: (loc) => ipcRenderer.invoke('live:setLocation', loc),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  remote: (name, arg) => (['info', 'newCode', 'removeDevice', 'tailscale', 'anywhere', 'tailnetInfo', 'tailnetDrive', 'tailnetSignIn', 'tailnetForget'].includes(name) ? ipcRenderer.invoke(`remote:${name}`, arg) : Promise.resolve(null)),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  useModel: (id) => ipcRenderer.invoke('model:use', id),
  askMic: () => ipcRenderer.invoke('mic:ask'),
  openLogs: () => ipcRenderer.invoke('logs:open'),
  activity: () => ipcRenderer.send('activity'),
  speak: (text, voice, speed) => ipcRenderer.invoke('voice:speak', { text, voice, speed }),
  vault: (name, ...args) => (VAULT_CALLS.has(name) ? ipcRenderer.invoke(`vault:${name}`, ...args) : Promise.resolve({ error: 'unknown call' })),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  quit: () => ipcRenderer.send('app:quit'),
  accounts: (name, ...args) => (ACCOUNT_CALLS.has(name) ? ipcRenderer.invoke(`accounts:${name}`, ...args) : Promise.resolve({ error: 'unknown call' })),
  getBrief: () => ipcRenderer.invoke('brief:get'),
  runBrief: () => ipcRenderer.invoke('brief:run'),
  openInGmail: (url) => ipcRenderer.invoke('brief:open', url),
  onBriefShow: on('brief:show'),
  confirmCalendar: (id, yes) => ipcRenderer.invoke('calendar:confirm', id, Boolean(yes)),
  networkLog: () => ipcRenderer.invoke('net:recent'),
});
