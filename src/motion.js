const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_STANDARD = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const hiddenMotions = new WeakMap();

export const prefersReducedMotion = () => reduced.matches;

export function animateIn(node, { distance = 6, duration = 240 } = {}) {
  if (!node || prefersReducedMotion()) return null;
  node.getAnimations().filter((animation) => animation.id === 'motion-enter' || animation.id === 'motion-exit').forEach((animation) => animation.cancel());
  const animation = node.animate(
    [{ opacity: 0, translate: `0 ${distance}px` }, { opacity: 1, translate: '0 0' }],
    { duration, easing: EASE_OUT },
  );
  animation.id = 'motion-enter';
  return animation;
}

export function animateOut(node, { distance = 4, duration = 140, onFinish } = {}) {
  if (!node) return null;
  if (prefersReducedMotion()) { onFinish?.(); return null; }
  const animation = node.animate(
    [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: `0 ${distance}px` }],
    { duration, easing: EASE_STANDARD },
  );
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
    node.removeAttribute('aria-hidden');
  }
  if (node.hidden === hidden) return;
  if (prefersReducedMotion()) { node.hidden = hidden; return; }
  if (hidden) {
    node.style.pointerEvents = 'none';
    node.setAttribute('aria-hidden', 'true');
    const animation = animateOut(node, {
      ...options,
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
    const animation = animateIn(node, options);
    if (animation) {
      hiddenMotions.set(node, animation);
      animation.onfinish = () => { if (hiddenMotions.get(node) === animation) hiddenMotions.delete(node); };
    }
  }
}

export function tapFeedback(node, scale = 0.97) {
  if (!node || prefersReducedMotion()) return;
  node.getAnimations().filter((animation) => animation.id === 'motion-tap').forEach((animation) => animation.cancel());
  const animation = node.animate(
    [{ scale: String(scale) }, { scale: '1' }],
    { duration: 120, easing: EASE_OUT },
  );
  animation.id = 'motion-tap';
}

export function textFeedback(node) {
  if (!node || prefersReducedMotion()) return;
  node.getAnimations().filter((animation) => animation.id === 'motion-text').forEach((animation) => animation.cancel());
  const animation = node.animate(
    [{ opacity: 0.45, translate: '0 2px' }, { opacity: 1, translate: '0 0' }],
    { duration: 150, easing: EASE_OUT },
  );
  animation.id = 'motion-text';
}
