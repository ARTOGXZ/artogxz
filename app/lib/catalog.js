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
    mmproj: model.mmproj ? path.join(modelsDir, model.mmproj) : null,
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
function plan(catalog, installed, budget, overrideId, { cool = false } = {}) {
  if (installed.length === 0) return null;
  const bySize = [...installed].sort((a, b) => b.needGB - a.needGB);
  // Models marked "manual" (the uncensored one) are never picked automatically.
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

module.exports = { loadCatalog, modelFiles, installedModels, plan };
