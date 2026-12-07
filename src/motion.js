const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_EXIT = 'cubic-bezier(0.32, 0.72, 0, 1)';
// Apple 液态玻璃物理弹簧（轻盈顺滑、微过冲 2.2%，用于悬浮透镜、按钮回弹、浮层弹出）
const EASE_SPRING = 'linear(0, 0.011, 0.043 2.2%, 0.167 5.2%, 0.562 12.2%, 0.858 18.8%, 0.985 24%, 1.022 29.5%, 1.014 37%, 1.003 48%, 0.999 62%, 1)';
const EASE_APPLE = 'cubic-bezier(0.25, 1, 0.5, 1)';
const hiddenMotions = new WeakMap();

export const prefersReducedMotion = () => reduced.matches;

export function animateIn(node, { distance = 8, x = 0, duration = 280, scale = 1, spring = false } = {}) {
  if (!node || prefersReducedMotion()) return null;
  node.getAnimations().filter((animation) => animation.id === 'motion-enter' || animation.id === 'motion-exit').forEach((animation) => animation.cancel());
  const from = { opacity: 0, translate: `${x}px ${distance}px` };
  const to = { opacity: 1, translate: '0 0' };
  if (scale !== 1) { from.scale = String(scale); to.scale = '1'; }
  const animation = node.animate([from, to], { duration, easing: spring ? EASE_SPRING : EASE_OUT });
  animation.id = 'motion-enter';
  return animation;
}

export function animateOut(node, { distance = 5, x = 0, duration = 140, scale = 1, onFinish } = {}) {
  if (!node) return null;
  if (prefersReducedMotion()) { onFinish?.(); return null; }
  const from = { opacity: 1, translate: '0 0' };
  const to = { opacity: 0, translate: `${x}px ${distance}px` };
  if (scale !== 1) { from.scale = '1'; to.scale = String(scale); }
  const animation = node.animate([from, to], { duration, easing: EASE_EXIT });
  animation.id = 'motion-exit';
  animation.onfinish = () => onFinish?.();
  return animation;
}

export function toggleHidden(node, hidden, options = {}) {
  if (!node) return;
  const running = hiddenMotions.get(node);
  if (running) {
    running.cancel();
    hiddenMotions.delete(node);
    node.style.pointerEvents = '';
    node.style.overflow = '';
    node.removeAttribute('aria-hidden');
  }
  if (node.hidden === hidden) return;
  if (prefersReducedMotion()) { node.hidden = hidden; return; }
  const { collapse = false, duration = hidden ? 150 : 240, distance = 6, x = 0, scale = 1, spring = false } = options;
  if (collapse) {
    if (hidden) {
      const style = getComputedStyle(node);
      const startHeight = node.getBoundingClientRect().height;
      node.style.pointerEvents = 'none';
      node.style.overflow = 'hidden';
      node.setAttribute('aria-hidden', 'true');
      const animation = node.animate(
        [
          { height: `${startHeight}px`, opacity: 1, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom },
          { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px' },
        ],
        { duration, easing: EASE_EXIT },
      );
      animation.id = 'motion-exit';
      hiddenMotions.set(node, animation);
      animation.onfinish = () => {
        if (hiddenMotions.get(node) !== animation) return;
        node.hidden = true;
        node.style.pointerEvents = '';
        node.style.overflow = '';
        node.removeAttribute('aria-hidden');
        hiddenMotions.delete(node);
      };
    } else {
      node.hidden = false;
      node.removeAttribute('aria-hidden');
      const style = getComputedStyle(node);
      const targetHeight = node.getBoundingClientRect().height;
      const pt = style.paddingTop;
      const pb = style.paddingBottom;
      node.style.overflow = 'hidden';
      const animation = node.animate(
        [
          { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px' },
          { height: `${targetHeight}px`, opacity: 1, paddingTop: pt, paddingBottom: pb },
        ],
        { duration, easing: EASE_OUT },
      );
      animation.id = 'motion-enter';
      hiddenMotions.set(node, animation);
      animation.onfinish = () => {
        if (hiddenMotions.get(node) !== animation) return;
        node.style.overflow = '';
        hiddenMotions.delete(node);
      };
    }
    return;
  }
  if (hidden) {
    node.style.pointerEvents = 'none';
    node.setAttribute('aria-hidden', 'true');
    const animation = animateOut(node, {
      distance, x, duration, scale,
      onFinish: () => {
        if (hiddenMotions.get(node) !== animation) return;
        node.hidden = true;
        node.style.pointerEvents = '';
        node.removeAttribute('aria-hidden');
        hiddenMotions.delete(node);
      },
    });
    if (animation) hiddenMotions.set(node, animation);
  } else {
    node.hidden = false;
    node.removeAttribute('aria-hidden');
    const animation = animateIn(node, { distance, x, duration, scale, spring });
    if (animation) {
      hiddenMotions.set(node, animation);
      animation.onfinish = () => { if (hiddenMotions.get(node) === animation) hiddenMotions.delete(node); };
    }
  }
}

export function tapFeedback(node, scale = 0.95) {
  if (!node || prefersReducedMotion()) return;
  node.getAnimations().filter((animation) => animation.id === 'motion-tap').forEach((animation) => animation.cancel());
  const animation = node.animate(
    [{ scale: String(scale) }, { scale: '1' }],
    { duration: 240, easing: EASE_SPRING },
  );
  animation.id = 'motion-tap';
}

export function textFeedback(node) {
  if (!node || prefersReducedMotion()) return;
  node.getAnimations().filter((animation) => animation.id === 'motion-text').forEach((animation) => animation.cancel());
  const animation = node.animate(
    [{ opacity: 0.45, translate: '0 2px' }, { opacity: 1, translate: '0 0' }],
    { duration: 180, easing: EASE_APPLE },
  );
  animation.id = 'motion-text';
}

// 交错入场：页面模块、状态胶囊、欢迎建议词依次轻盈浮入。
export function staggerIn(nodes, { distance = 10, x = 0, duration = 280, stagger = 42, startDelay = 0, scale = 0.975 } = {}) {
  const list = Array.from(nodes || []).filter((node) => node?.isConnected);
  if (!list.length || prefersReducedMotion()) return [];
  return list.map((node, index) => {
    node.getAnimations().filter((animation) => animation.id === 'motion-stagger').forEach((animation) => animation.cancel());
    const from = { opacity: 0, translate: `${x}px ${distance}px` };
    const to = { opacity: 1, translate: '0 0' };
    if (scale !== 1) { from.scale = String(scale); to.scale = '1'; }
    const animation = node.animate(
      [from, to],
      { duration, delay: startDelay + index * stagger, easing: EASE_OUT, fill: 'backwards' },
    );
    animation.id = 'motion-stagger';
    return animation;
  });
}

// 液态玻璃滑动透镜：同时平滑过渡位置与宽度，在不同字长的胶囊项之间产生真实液态伸缩感；
// 用 offsetLeft/offsetTop 链取布局位置，快速切换随时从当前视觉状态无缝续接。
export function moveIndicator(indicator, target, { duration = 360 } = {}) {
  if (!indicator?.isConnected || !target?.isConnected) return null;
  const container = indicator.offsetParent;
  if (!container || !target.offsetWidth || !target.offsetHeight) return null;
  let x = 0, y = 0, node = target;
  while (node && node !== container) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent; }
  if (node !== container) return null;
  const computed = getComputedStyle(indicator);
  const fromTranslate = computed.translate;
  const fromWidth = computed.width;
  indicator.getAnimations().filter((animation) => animation.id === 'motion-indicator').forEach((animation) => animation.cancel());
  const toWidth = `${target.offsetWidth}px`;
  const toTranslate = `${x}px ${y}px`;
  const parsedW = parseFloat(fromWidth);
  const hasPrev = Boolean(fromTranslate && fromTranslate !== 'none' && Number.isFinite(parsedW) && parsedW > 0);
  const prevParts = hasPrev ? fromTranslate.trim().split(/\s+/).map(parseFloat) : [];
  const prevX = Number.isFinite(prevParts[0]) ? prevParts[0] : x;
  const prevY = Number.isFinite(prevParts[1]) ? prevParts[1] : 0;
  const startTranslate = hasPrev ? `${prevX}px ${prevY}px` : toTranslate;
  const startWidth = hasPrev ? `${parsedW}px` : toWidth;
  indicator.style.width = toWidth;
  indicator.style.height = `${target.offsetHeight}px`;
  indicator.style.translate = toTranslate;
  const unchanged = !hasPrev || (Math.abs(prevX - x) < 0.5 && Math.abs(prevY - y) < 0.5 && Math.abs(parsedW - target.offsetWidth) < 0.5);
  if (prefersReducedMotion() || duration <= 0 || unchanged) return null;
  const animation = indicator.animate(
    [{ translate: startTranslate, width: startWidth }, { translate: toTranslate, width: toWidth }],
    { duration, easing: EASE_SPRING },
  );
  animation.id = 'motion-indicator';
  return animation;
}

// 可中断 FLIP：测量变更前后矩形，反向平移缩放后以柔和苹果曲线归位。
export function flip(node, mutate, { duration = 310 } = {}) {
  if (!node) return null;
  const before = node.getBoundingClientRect();
  node.getAnimations().filter((animation) => animation.id === 'motion-flip').forEach((animation) => animation.cancel());
  mutate?.();
  const after = node.getBoundingClientRect();
  if (prefersReducedMotion() || before.width <= 1 || after.width <= 1
    || (Math.abs(before.width - after.width) <= 1 && Math.abs(before.height - after.height) <= 1)) return null;
  const animation = node.animate([
    { translate: `${after.left - before.left}px ${after.top - before.top}px`, scale: `${before.width / after.width} ${before.height / after.height}`, transformOrigin: 'top left' },
    { translate: '0 0', scale: '1', transformOrigin: 'top left' },
  ], { duration, easing: EASE_OUT });
  animation.id = 'motion-flip';
  return animation;
}

// 液态玻璃镜面折射光斑：事件委托 + rAF 节流，仅更新 CSS 变量，不触发重排；reduced-motion 下静默。
export function bindSpecular(root = document) {
  let active = null, pendingEvent = null, raf = 0;
  const flush = () => {
    raf = 0;
    const event = pendingEvent;
    pendingEvent = null;
    if (!event || prefersReducedMotion()) return;
    const target = event.target?.closest?.('[data-specular]') || null;
    if (active && active !== target) active.style.setProperty('--mo', '0');
    active = target;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    target.style.setProperty('--mx', `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    target.style.setProperty('--my', `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    target.style.setProperty('--mo', '1');
  };
  root.addEventListener('pointermove', (event) => {
    if (prefersReducedMotion()) return;
    pendingEvent = event;
    if (!raf) raf = requestAnimationFrame(flush);
  }, { passive: true });
  root.addEventListener('pointerleave', () => {
    if (active) { active.style.setProperty('--mo', '0'); active = null; }
  });
}
