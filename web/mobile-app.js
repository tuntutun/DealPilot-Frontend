(() => {
  'use strict';
  const root = document.getElementById('app');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  const cart = window.CartCompare.create(escape);
  let connected = false, last = '';
  function render() {
    if (!connected) return;
    const html = cart.render();
    if (last === html) return;
    last = html;
    const old = root.querySelector('#dp');
    const previous = old?.dataset.page;
    const offset = old?.querySelector('.dp-scroll')?.scrollTop || 0;
    root.innerHTML = '<section class="page home-page cart-page">' + html + '</section>';
    const next = root.querySelector('#dp');
    if (previous === next.dataset.page) {
      const scroll = next.querySelector('.dp-scroll');
      if (scroll) scroll.scrollTop = offset;
    }
  }
  function accept(state) {
    connected = state?.compareHome === true;
    if (!connected) {
      last = '';
      root.innerHTML = '<div class="empty-state" role="status">正在连接手机购物车…</div>';
      return;
    }
    cart.accept(state);
    render();
  }
  function route() {
    // Old task URLs and notifications must never create or resume a shopping task.
    const pages = new Map([['#history','records'], ['#me','me']]);
    cart.action(pages.get(location.hash) || 'home');
    render();
  }
  function back(event) {
    if (connected && cart.back()) {
      event.preventDefault();
      render();
    }
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-action="cart-view"]');
    if (!button || button.disabled || !connected) return;
    event.preventDefault();
    cart.action(button.dataset.dest);
    render();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') back(event); });
  window.addEventListener('dealpilot:back', back);
  window.addEventListener('dealpilot:native-state', event => accept(event.detail || window.dealpilotNativeState));
  window.addEventListener('dealpilot:open-task', () => { cart.action('home'); render(); });
  window.addEventListener('hashchange', route);
  route();
  accept(window.dealpilotNativeState);
})();
