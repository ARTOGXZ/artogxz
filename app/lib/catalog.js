'use strict';
// Picks which model (and so which capability tier) this device gets.

const fs = require('fs');
const path = require('path');
const { fits } = require('./hardware');

function loadCatalog(appDir) {
  return JSON.parse(fs.readFileSync(path.join(appDir, 'catalog.json'), 'utf8'));
}

function modelFiles(model, modelsDir) {
  return {
    model: path.join(modelsDir, model.file),
    // mmprojAs: the vision file's name on the drive, when the repository's name is too generic
    // to share the models folder (Qwen's is just mmproj-F16.gguf).
    mmproj: model.mmproj ? path.join(modelsDir, model.mmprojAs || model.mmproj) : null,
  };
}

function installedModels(catalog, modelsDir) {
  return catalog.models.filter((m) => {
    const f = modelFiles(m, modelsDir);
    return fs.existsSync(f.model) && (!f.mmproj || fs.existsSync(f.mmproj));
  });
}

// cool (Keep it cool): the automatic choice skips Full-mode models (12B, 26B), which do
// about three times the work per word of E4B; a model chosen in Settings is still used.
// Which model is better, for the automatic choice: the catalog's "quality" when it has one (a
// newer, smaller model can beat an older, bigger one: Qwen3.5 9B over Gemma 4 12B), else size.
const better = (a, b) => ((b.quality != null ? b.quality : b.needGB) - (a.quality != null ? a.quality : a.needGB)) || (b.needGB - a.needGB);
function plan(catalog, installed, budget, overrideId, { cool = false } = {}) {
  if (installed.length === 0) return null;
  const bySize = [...installed].sort(better);
  // Models marked "manual" (the uncensored one, MiMo) are never picked automatically.
  let autoList = bySize.filter((m) => !m.manual);
  if (cool && autoList.some((m) => m.tier !== 'full')) autoList = autoList.filter((m) => m.tier !== 'full');
  const pool = autoList.length ? autoList : bySize;
  const auto = pool.find((m) => fits(m, budget)) || pool[pool.length - 1];
  const override = overrideId ? installed.find((m) => m.id === overrideId) : null;
  const model = override || auto;
  return {
    model,
    automatic: auto.id,
    overridden: Boolean(override) && override.id !== auto.id,
    fitsDevice: fits(model, budget),
    tierId: model.tier,
    tier: catalog.tiers[model.tier],
    options: bySize.map((m) => ({ id: m.id, name: m.name, tier: m.tier, sizeGB: m.sizeGB, needGB: m.needGB, fits: fits(m, budget), note: m.note || '' })),
  };
}

// When a smaller model than the best one for this device is running, which one would be
// better and why it isn't used: 'cool' (Keep it cool is on), 'heat' (the computer got hot),
// 'chosen' (picked in Settings), 'failed' (it would not load; detail says why). Else null.
function smallerWhy({ installed, budget, loadedId, overrideId = null, cool = false, heat = false, failed = '' }) {
  const best = [...installed].filter((m) => !m.manual && fits(m, budget)).sort(better)[0];
  const loaded = installed.find((m) => m.id === loadedId);
  if (!best || !loaded || loaded.id === best.id || better(loaded, best) <= 0) return null;
  const out = { best: { id: best.id, name: best.name }, running: { id: loaded.id, name: loaded.name } };
  if (failed) return { ...out, reason: 'failed', detail: String(failed).split('\n')[0].slice(0, 200) };
  if (heat) return { ...out, reason: 'heat' };
  if (overrideId && overrideId === loaded.id) return { ...out, reason: 'chosen' };
  if (cool) return { ...out, reason: 'cool' };
  return null;
}

module.exports = { loadCatalog, modelFiles, installedModels, plan, smallerWhy, better };
