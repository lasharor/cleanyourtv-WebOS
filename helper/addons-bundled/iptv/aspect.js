'use strict';
// The picture format of Live TV. The video is drawn by the TV's player on its own plane, under the page, so CSS cannot change it; the
// TV's own aspect ratio can. It is kept per app (settingsservice, category aspectRatio, key arcPerApp, app_id), and the launcher is the
// app that shows Live TV. The value the viewer had is kept before the first change (in a file, so a restart in between does not lose
// it) and put back with 'restore' (when Live TV closes, or a channel has no format of its own).

const fs = require('fs');

const APP = 'com.webos.app.home';
const MODES = ['original', '16x9', '4x3', 'vertZoom', 'allDirZoom'];
const S = 'luna://com.webos.settingsservice/';

// deps: luna(uri, payload) → answer, file: where the viewer's own value waits to be put back
function create(deps) {
  const luna = deps.luna,
    file = deps.file;
  const kept = () => {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8')).arcPerApp;
      return MODES.indexOf(v) >= 0 ? v : '';
    } catch (_) {
      return '';
    }
  };
  const write = mode => luna(S + 'setSystemSettings', { category: 'aspectRatio', app_id: APP, settings: { arcPerApp: mode } });
  // mode: one of MODES, or 'restore'
  async function set(mode) {
    if (mode === 'restore') {
      const v = kept();
      if (!v) return { ok: true, mode: '' };
      const r = await write(v);
      if (!r || r.returnValue === false) return { error: (r && r.errorText) || 'The TV refused.' };
      try {
        fs.unlinkSync(file);
      } catch (_) {}
      return { ok: true, mode: v };
    }
    if (MODES.indexOf(mode) < 0) return { error: 'bad request' };
    if (!kept()) {
      const now = await luna(S + 'getSystemSettings', { category: 'aspectRatio', keys: ['arcPerApp'], app_id: APP });
      const v = now && now.settings && now.settings.arcPerApp;
      try {
        fs.writeFileSync(file, JSON.stringify({ arcPerApp: MODES.indexOf(v) >= 0 ? v : 'original' }));
      } catch (_) {}
    }
    const r = await write(mode);
    if (!r || r.returnValue === false) return { error: (r && r.errorText) || 'The TV refused.' };
    return { ok: true, mode };
  }
  return { set };
}

module.exports = { create, MODES };
