(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeComposer = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const document = root.document, bound = new WeakSet();
  let frame = null, baseline = 0, baselineWidth = 0, composing = false, mounted = null, compositionChanged = () => {};
  let hadKeyboard = false, dismissedKeyboard = false;

  function visibleViewport(viewport, innerHeight) {
    const unzoomed = viewport && Math.abs((viewport.scale || 1) - 1) < .01;
    return {height: Math.max(0, Math.round(unzoomed && viewport.height > 0 ? viewport.height : innerHeight || 0)),
      top: Math.max(0, Math.round(unzoomed ? viewport.offsetTop || 0 : 0))};
  }
  function input() {
    const node = document?.getElementById('demand');
    return node?.isConnected && node.closest('.home-page') ? node : null;
  }
  function inputHeightLimit(height) { return height > 0 ? Math.max(24, Math.min(112, height - 260)) : 112; }
  function fitInput(node, visibleHeight) {
    if (!node?.isConnected) return;
    const scroll = node.scrollTop;
    const limit = inputHeightLimit(visibleHeight ?? (document ? visibleViewport(root.visualViewport, root.innerHeight).height : 0));
    node.style.maxHeight = limit + 'px';
    node.style.height = 'auto';
    const natural = node.scrollHeight;
    node.style.height = Math.max(24, Math.min(limit, natural)) + 'px';
    node.style.overflowY = natural > limit ? 'auto' : 'hidden';
    node.scrollTop = node === document?.activeElement && node.selectionEnd === node.value.length && natural > limit
      ? natural : scroll;
  }
  function syncViewport() {
    if (!document) return;
    const node = input(), page = node?.closest('.home-page');
    document.documentElement.dataset.homeActive = String(!!node);
    if (!node) return;
    // Android has already resized the WebView for system bars and IME. Use its
    // visible viewport directly; never subtract a guessed keyboard height.
    const viewport = visibleViewport(root.visualViewport, root.innerHeight);
    fitInput(node, viewport.height);
    document.documentElement.style.setProperty('--home-visible-height', viewport.height + 'px');
    document.documentElement.style.setProperty('--home-viewport-top', viewport.top + 'px');
    // Rotation and split-screen resizing change the available height without
    // an IME. Do not compare the new layout against the old portrait baseline.
    const width = Math.round(root.innerWidth || document.documentElement.clientWidth || 0);
    if (width && width !== baselineWidth) { baseline = viewport.height; baselineWidth = width; }
    baseline = Math.max(baseline, viewport.height);
    const focused = document.activeElement === node;
    const keyboard = focused && baseline - viewport.height > 100;
    // Back can dismiss Android's IME without blurring its textarea. Restore the
    // full checklist in that case, while keeping the same draft and attachments.
    if (hadKeyboard && !keyboard) dismissedKeyboard = true;
    if (keyboard) dismissedKeyboard = false;
    if (!focused) dismissedKeyboard = false;
    hadKeyboard = keyboard;
    page.classList.toggle('keyboard-open', keyboard);
    page.classList.toggle('input-mode', focused && !dismissedKeyboard);
  }
  function schedule() {
    if (!document || frame !== null) return;
    frame = root.requestAnimationFrame(() => { frame = null; syncViewport(); });
  }
  function mount() {
    const node = input();
    if (mounted !== node) { mounted = node; composing = false; compositionChanged(); }
    if (node && !bound.has(node)) {
      bound.add(node);
      node.addEventListener('pointerdown', () => { dismissedKeyboard = false; schedule(); });
      node.addEventListener('input', () => { fitInput(node); schedule(); });
      node.addEventListener('compositionstart', () => { composing = true; compositionChanged(); });
      node.addEventListener('compositionend', () => { composing = false; fitInput(node); schedule(); compositionChanged(); });
    }
    fitInput(node);syncViewport();
  }
  function focus() { input()?.focus({preventScroll: true});schedule(); }
  if (document) {
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    root.addEventListener('resize', schedule);
    root.visualViewport?.addEventListener('resize', schedule);
    root.visualViewport?.addEventListener('scroll', schedule);
    root.addEventListener('dealpilot:native-state', schedule);
    root.addEventListener('dealpilot:insets', schedule);
    root.addEventListener('pageshow', schedule);
    root.addEventListener('pagehide', () => { if (frame !== null) root.cancelAnimationFrame(frame);frame = null; });
  }
  return {mount, focus, fitInput, syncViewport, visibleViewport, inputHeightLimit,
    isComposing: () => composing, onCompositionChange: callback => { compositionChanged = callback; }};
});
