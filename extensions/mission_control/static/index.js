// extensions/mission_control/static/index.js — Mission Control workspace descriptor.
//
// The UI is agent-loopd's own module (agent-loop/agentloop/ui/mc.js in omega-code), loaded through
// this extension's same-origin proxy so there is one copy of it. API calls go to the proxy too,
// which adds the agent-loopd key server-side (see backend.py).

const BASE = '/api/mission-control';
let ui = null;
let host = null;
let loading = false;
let attempt = 0;

async function loadUI() {
  if (ui || loading || !host) return;
  loading = true;
  try {
    const suffix = attempt++ ? `?t=${Date.now()}` : '';
    const mod = await import(`${BASE}/ui/mc.js${suffix}`);
    host.innerHTML = '';
    ui = mod.mount(host, { apiBase: BASE, auth: 'proxy', useHash: false, lazy: true });
    if (mounted.wantActive) ui.activate();
  } catch (err) {
    host.innerHTML = `<div style="padding:1rem;color:#f87171">Couldn't load Mission Control from agent-loopd: ${String(err.message || err).replace(/</g, '&lt;')}.<br>
      Check AGENT_LOOP_URL / AGENT_LOOP_API_KEY in Odysseus's .env and that agent-loopd is running.
      <div style="margin-top:.6rem"><button type="button" id="mc-ext-retry" style="padding:.25rem .7rem;cursor:pointer">Retry</button></div></div>`;
    host.querySelector('#mc-ext-retry')?.addEventListener('click', () => loadUI());
  } finally {
    loading = false;
  }
}

async function mount(container) {
  host = document.createElement('div');
  host.style.cssText = 'height:100%;overflow:auto;';
  container.append(host);
  await loadUI();
}
const mounted = { wantActive: false };

export default {
  id: 'mission-control',
  route: '/mission-control',
  title: 'Mission Control',
  surface: 'both',
  defaultDisplay: 'page',
  collapseSidebar: true,
  mount,
  activate() { mounted.wantActive = true; if (ui) ui.activate(); else loadUI(); },
  deactivate() { mounted.wantActive = false; ui?.deactivate(); },
};
