import { bridge } from './bridge.js';
import { icon } from './icons.js';
import { initAppearance } from './appearance.js';
import { textFeedback, toggleHidden } from './motion.js';

export async function initCapture(app) {
  document.body.classList.add('capture-body');
  bridge.getSettings().then((settings) => initAppearance(settings)).catch(() => {});
  let state = null, start = null, bounds = null, submitting = false, released = false, loading = true, pendingRelease = false, loadToken = 0;
  app.innerHTML = `<div class="capture-stage" id="capture-stage"><img id="screen-image" alt="待圈选的桌面" draggable="false"><div class="capture-dimmer"></div><div class="selection-box" hidden><span class="selection-size"></span><i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i></div><div class="capture-tip"><span class="tiny-logo">${icon('logo')}</span><strong>拖出你想问的区域</strong><span class="capture-tip-sub">选好后直接提问</span><kbd>Esc</kbd><span>取消</span></div><div class="capture-error" role="alert" hidden></div></div>`;
  const stage = document.querySelector('#capture-stage');
  const box = document.querySelector('.selection-box');
  const image = document.querySelector('#screen-image');
  const dimmer = document.querySelector('.capture-dimmer');
  const tip = document.querySelector('.capture-tip');
  const alert = document.querySelector('.capture-error');
  image.style.visibility = 'hidden';
  function valid() { return bounds && bounds.width >= 12 && bounds.height >= 12; }
  async function finish() {
    if (!state || submitting || loading) return;
    if (!valid()) { if (state.hold) await bridge.cancelCapture(); return; }
    submitting = true;
    try {
      await bridge.finishCapture({ x: bounds.x * state.width / innerWidth, y: bounds.y * state.height / innerHeight, width: bounds.width * state.width / innerWidth, height: bounds.height * state.height / innerHeight });
    } catch (error) {
      submitting = false;
      toggleHidden(alert, false, { distance: 4, duration: 150 });
      alert.textContent = `${error.message} 按 Esc 退出。`;
      textFeedback(alert);
    }
  }
  function release() { if (!state || released || loading) return; released = true; finish(); }
  async function load() {
    const token = ++loadToken;
    loading = true;
    const next = await bridge.getCapture();
    if (token !== loadToken) return;
    if (!next) { loading = false; return; }
    state = next; start = null; bounds = null; submitting = false; released = false;
    stage.dataset.session = String(state.session ?? 0);
    box.hidden = true; dimmer.hidden = false; toggleHidden(alert, true, { distance: 3, duration: 120 });
    tip.classList.remove('quiet');
    tip.querySelector('strong').textContent = state.hold ? '按住唤起键，拖出你想问的区域' : '拖出你想问的区域';
    const sub = state.hold ? '松开唤起键提问' : '选好后直接提问';
    // 并入模式要在圈选时就说清楚，免得用户以为开了新对话。
    tip.querySelector('.capture-tip-sub').textContent = state.append ? `并入当前对话 · ${sub}` : sub;
    textFeedback(tip);
    image.style.visibility = 'hidden';
    image.src = state.dataUrl;
    try { await image.decode(); } catch {}
    if (token !== loadToken) return;
    image.style.visibility = '';
    loading = false;
    if (state.hold && (state.released || pendingRelease)) { pendingRelease = false; release(); }
  }
  bridge.onCapture((event) => {
    if (event.ended) { loadToken++; state = null; loading = true; pendingRelease = false; image.removeAttribute('src'); image.style.visibility = 'hidden'; box.hidden = true; dimmer.hidden = false; return; }
    if (event.session && event.session !== state?.session) { pendingRelease = Boolean(event.release); load(); return; }
    if (event.release) { pendingRelease = true; if (state?.hold && !loading) release(); }
  });
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || submitting || released || loading || !state) return;
    start = { x: event.clientX, y: event.clientY }; bounds = null; stage.setPointerCapture(event.pointerId);
    tip.classList.add('quiet');
  });
  stage.addEventListener('pointermove', (event) => {
    if (!start || submitting) return;
    const px = Math.max(0, Math.min(innerWidth, event.clientX)), py = Math.max(0, Math.min(innerHeight, event.clientY));
    bounds = { x: Math.min(start.x, px), y: Math.min(start.y, py), width: Math.abs(px - start.x), height: Math.abs(py - start.y) };
    box.hidden = false;
    Object.assign(box.style, { left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
    dimmer.hidden = true;
    document.querySelector('.selection-size').textContent = `${Math.round(bounds.width)} × ${Math.round(bounds.height)}`;
  });
  stage.addEventListener('pointerup', (event) => {
    if (event.button !== 0 || !start) return;
    start = null;
    if (!state.hold) finish();
    else { tip.querySelector('strong').textContent = valid() ? '选区已就绪，松开唤起键即可提问' : '选区太小，请重新拖出一块区域'; textFeedback(tip.querySelector('strong')); }
  });
  stage.addEventListener('contextmenu', (event) => { event.preventDefault(); bridge.cancelCapture(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') bridge.cancelCapture();
    if (event.key === 'Enter') finish();
  });
  if (!bridge.native) document.addEventListener('keyup', (event) => { if (event.key === ' ' && state?.hold) release(); });
  await load();
}