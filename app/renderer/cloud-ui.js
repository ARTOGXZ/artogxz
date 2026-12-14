'use strict';
/* global $, el, pai, settings, saveSetting, toast, switchCell, refreshCloudButton */
// Settings → Online AI (main.js cloud:*, lib/cloud.js): Claude through Anthropic's API, Gemini
// through Google's API, or any other OpenAI-compatible service (OpenAI, OpenRouter, …). Each keeps
// its own API key, encrypted on the drive. Off until chosen: per question ("ask Claude: …",
// "ask Gemini: …", the ☁ button) or for every question.

let cloudTab = null; // the service shown on the page (starts on the chosen one)

const CLOUD_TABS = [['claude', 'Claude'], ['gemini', 'Gemini'], ['openai', 'ChatGPT & others']];

async function renderCloudPage() {
  const body = $('#cloud-body');
  if (!body) return;
  const chosen = await pai.cloud('state');
  if (!chosen || chosen.error) { body.replaceChildren(el('p', 'footnote', (chosen && chosen.error) || 'Online AI settings are not available.')); return; }
  if (!cloudTab) cloudTab = chosen.chosen;
  const st = await pai.cloud('state', cloudTab);
  body.replaceChildren();
  if (typeof refreshCloudButton === 'function') refreshCloudButton();

  body.append(el('p', 'footnote', 'Use a paid online AI for questions that need more than the model on this computer. Say "ask Claude: …", "ask Gemini: …" or "ask ChatGPT: …", or press ☁ next to the message box, for one question; or use it for every question below. What is sent: your question and this chat, the time, your approximate city and the weather, and a screenshot or file when the question has one. Your memories and notes only when you allow it below. Sounds the wake word picks up are always checked on this computer.'));

  // Which service the page shows
  const seg = el('div', 'segmented');
  for (const [id, name] of CLOUD_TABS) {
    const ready = chosen.anyReady.includes(id);
    const b = el('button', cloudTab === id ? 'on' : null, `${name}${ready ? ' ✓' : ''}`);
    b.type = 'button';
    b.onclick = () => { cloudTab = id; renderCloudPage(); };
    seg.append(b);
  }
  body.append(seg);

  const g1 = el('div', 'group');
  if (st.provider === 'claude') {
    const model = el('select');
    for (const m of st.claudeModels) { const o = el('option', null, `${m.name} · $${m.input} / $${m.output}`); o.value = m.id; model.append(o); }
    model.value = st.claudeModels.some((m) => m.id === st.model) ? st.model : 'claude-opus-5-5';
    model.onchange = () => saveSetting({ cloudModel: model.value }).then(renderCloudPage);
    const r = el('label', 'cell'); r.append(el('span', 'label', 'Model'), model); g1.append(r);
  } else if (st.provider === 'gemini') {
    // Google's list of models for this key: names change often, so they aren't written in here.
    const model = el('select');
    const pick = el('option', null, st.hasKey ? 'Loading Google\'s models…' : 'Save the API key first'); pick.value = ''; model.append(pick);
    if (st.model) { const o = el('option', null, st.model); o.value = st.model; model.append(o); model.value = st.model; }
    model.disabled = !st.hasKey;
    model.onchange = () => { if (model.value) saveSetting({ geminiModel: model.value }).then(renderCloudPage); };
    const r = el('label', 'cell'); r.append(el('span', 'label', 'Model'), model); g1.append(r);
    if (st.hasKey) {
      pai.cloud('models', 'gemini').then((res) => {
        if (!res || !res.ok) { pick.textContent = res && res.message ? 'Couldn\'t load the list' : 'Choose a model'; if (res && res.message) toast(res.message, 'error', 7000); return; }
        model.replaceChildren();
        const none = el('option', null, 'Choose a model…'); none.value = ''; model.append(none);
        const ids = res.models.map((m) => m.id);
        if (st.model && !ids.includes(st.model)) ids.unshift(st.model);
        for (const id of ids) { const o = el('option', null, id); o.value = id; model.append(o); }
        model.value = st.model || '';
      }).catch(() => { pick.textContent = 'Couldn\'t load the list'; });
    }
  } else {
    const preset = el('select');
    const none = el('option', null, 'Choose a service…'); none.value = ''; preset.append(none);
    for (const p of st.presets) { const o = el('option', null, p.name); o.value = p.baseUrl; preset.append(o); }
    preset.value = st.presets.some((p) => p.baseUrl === st.baseUrl) ? st.baseUrl : '';
    const base = el('input'); base.type = 'url'; base.placeholder = 'https://…/v1'; base.value = st.baseUrl || '';
    const model = el('input'); model.type = 'text'; model.placeholder = 'the model\'s name, as the service writes it'; model.value = st.model || '';
    // The service's own list of models for this key, to pick from (typing a name still works).
    if (st.hasKey && st.baseUrl) {
      const list = el('datalist');
      list.id = 'cloud-model-list';
      model.setAttribute('list', list.id);
      model.placeholder = 'Loading the service\'s models… (or type a name)';
      pai.cloud('models', 'openai').then((res) => {
        model.placeholder = 'Choose or type the model\'s name';
        if (!res || !res.ok) return;
        for (const m of res.models.slice(0, 300)) { const o = el('option'); o.value = m.id; list.append(o); }
      }).catch(() => {});
      body.append(list);
    }
    preset.onchange = () => { if (preset.value) { base.value = preset.value; saveSetting({ cloudBaseUrl: preset.value }).then(renderCloudPage); } };
    base.onchange = () => saveSetting({ cloudBaseUrl: base.value.trim() }).then(renderCloudPage);
    model.onchange = () => saveSetting({ cloudOtherModel: model.value.trim() }).then(renderCloudPage);
    const r2 = el('label', 'cell'); r2.append(el('span', 'label', 'Service'), preset); g1.append(r2);
    const r3 = el('label', 'cell'); r3.append(el('span', 'label', 'Address'), base); g1.append(r3);
    const r4 = el('label', 'cell'); r4.append(el('span', 'label', 'Model'), model); g1.append(r4);
  }

  // API key (this service's own)
  const key = el('input'); key.type = 'password'; key.autocomplete = 'off'; key.placeholder = st.hasKey ? 'Saved (type a new one to replace it)' : 'Paste your API key';
  const save = el('button', 'btn', 'Save key');
  save.onclick = async () => {
    const r = await pai.cloud('setKey', { provider: st.provider, key: key.value });
    if (!r || r.error) { toast((r && r.error) || 'It couldn\'t be saved.', 'error'); return; }
    toast(r.ok ? (key.value ? 'API key saved, encrypted on the drive.' : 'API key removed.') : r.message, r.ok ? 'ok' : 'error');
    key.value = '';
    renderCloudPage();
  };
  const rk = el('div', 'cell'); rk.append(el('span', 'label', 'API key'), key, save); g1.append(rk);
  const test = el('button', 'cell link', st.ready ? 'Check it works' : (st.hasKey ? 'Check it works (choose a model first)' : 'Check it works (save a key first)'));
  test.disabled = !st.ready;
  test.onclick = async () => {
    test.disabled = true; test.textContent = 'Checking…';
    const r = await pai.cloud('check', st.provider);
    toast(r && r.message ? r.message : ((r && r.error) || 'No answer.'), r && r.ok ? 'ok' : 'error', 9000);
    renderCloudPage();
  };
  g1.append(test);
  if (st.provider !== chosen.chosen) {
    const use = el('button', 'cell link', `Make ${CLOUD_TABS.find((t) => t[0] === st.provider)[1]} the one Aeva uses`);
    use.onclick = () => saveSetting({ cloudProvider: st.provider }).then(renderCloudPage);
    g1.append(use);
  }
  body.append(g1);

  const notes = {
    claude: 'Get a key at platform.claude.com (Claude Console → API keys). It is billed by use, separately from a claude.ai Pro or Max plan, which other apps can\'t use. The prices next to each model are US dollars per million tokens read / written. If a model declines a question, a fallback model answers it automatically (not on Haiku).',
    gemini: 'Get a key at aistudio.google.com (Get API key). Google\'s free tier has daily limits, and on the free tier Google may use what you send to improve its products; with billing turned on it doesn\'t. A Google AI Pro subscription doesn\'t include API use. Flash models are faster and cheaper; Pro models are stronger.',
    openai: 'ChatGPT\'s models: choose OpenAI as the service and get a key at platform.openai.com (API keys). It is billed by use, separately from a ChatGPT Plus or Pro plan, which other apps can\'t use. Also any other service with an OpenAI-compatible API (OpenRouter, Mistral, Groq…). Only https addresses are accepted.',
  };
  body.append(el('p', 'footnote', notes[st.provider]));
  if (st.provider === 'claude' && !st.sdk) body.append(el('p', 'footnote warn', 'The Claude connection isn\'t on this drive yet. Run the drive setup again (SETUP-DRIVE-MAC.command) to add it.'));
  body.append(el('p', 'footnote', chosen.configured ? `Aeva uses ${chosen.label} when a question goes online. "Ask Claude: …" or "ask Gemini: …" uses that one when it is set up.` : 'No online AI is set up yet: Aeva answers everything on this computer.'));

  // How it is used
  const g3 = el('div', 'group');
  g3.append(switchCell('Use it for every question', settings.cloudDefault === true, (v) => saveSetting({ cloudDefault: v })));
  g3.append(switchCell('Share my memories and notes with it', settings.cloudShareMemory === true, (v) => saveSetting({ cloudShareMemory: v })));
  g3.append(switchCell('Use it for research, digests and the morning summary', settings.cloudBackground === true, (v) => saveSetting({ cloudBackground: v })));
  body.append(g3);
  body.append(el('p', 'footnote', 'Each answer from it says which model answered, how many tokens it used and, for Claude, the estimated cost at list prices. With "every question" off, the model on this computer answers unless you ask for the online one.'));
}
