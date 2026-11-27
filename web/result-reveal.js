(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.ResultReveal = factory(root);
})(typeof globalThis === 'object' ? globalThis : this, function (host) {
  'use strict';
  const segmenter = typeof Intl === 'object' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', {granularity: 'grapheme'}) : null;
  const graphemes = text => segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
  const numeric = '(?:[+\\-−＋－]\\s*(?:[¥￥$€£]\\s*)?|[¥￥$€£]\\s*(?:[+\\-−＋－]\\s*)?)?' +
    '(?:[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+|[0-9０-９]+)(?:[.．][0-9０-９]+)?' +
    '(?:\\s*(?:天猫积分|淘金币|京豆|积分|金币|元|[%％]|折|件))?';
  function splitDisplayUnits(value) {
    const text = String(value ?? ''), parts = graphemes(text), boundaries = new Set([0]), result = [];
    let boundary = 0, offset = 0;
    for (const part of parts) { boundary += part.length; boundaries.add(boundary); }
    for (const match of text.matchAll(new RegExp(numeric, 'gu'))) {
      if (!boundaries.has(match.index) || !boundaries.has(match.index + match[0].length)) continue;
      for (const part of graphemes(text.slice(offset, match.index))) result.push(part);
      result.push(match[0]); offset = match.index + match[0].length;
    }
    for (const part of graphemes(text.slice(offset))) result.push(part);
    return result;
  }
  function appendNext(value, displayed, steps = 1) {
    const full = String(value ?? ''), shown = String(displayed ?? ''), units = splitDisplayUnits(full);
    const limit = full.startsWith(shown) ? shown.length : 0;
    let index = 0, length = 0;
    while (index < units.length && length + units[index].length <= limit) length += units[index++].length;
    const count = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
    return units.slice(0, Math.min(units.length, index + count)).join('');
  }
  function fingerprint(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    return text.length + ':' + (hash >>> 0).toString(16);
  }
  function createModel(snapshot) {
    const pages = new Map();
    const restored = new Map(Array.isArray(snapshot?.pages) ? snapshot.pages.slice(0, 8).filter(page =>
      typeof page?.key === 'string' && page.key.length <= 200).map(page => [page.key, page]) : []);
    function get(key) {
      if (!pages.has(key)) {
        const saved = restored.get(key);
        pages.set(key, {key, paused: saved?.paused === true, skip: saved?.skip === true, stopped: false,
          order: [], segments: new Map(), saved: new Map(Array.isArray(saved?.segments) ? saved.segments.slice(0, 500)
            .filter(item => typeof item?.id === 'string' && typeof item?.source === 'string').map(item => [item.id, item]) : [])});
      }
      return pages.get(key);
    }
    function sync(key, input, options = {}) {
      const page = get(key), existed = page.order.length > 0;
      page.stopped = options.stopped === true;page.externallyPaused=options.paused===true;
      page.order = [];
      for (const item of input) {
        const id = String(item.key), full = String(item.text ?? '');
        if (page.order.includes(id)) continue;
        page.order.push(id);
        let record = page.segments.get(id);
        if (!record || record.full !== full) {
          const units = splitDisplayUnits(full), signature = fingerprint(full), saved = page.saved.get(fingerprint(id));
          // A changed fact replaces its old sentence immediately. Never animate
          // a correction through stale or partially changed numerical claims.
          const corrected = !!record || !!saved && saved.source !== signature;
          const count = corrected || page.skip || options.reducedMotion || page.stopped && !existed
            ? units.length : saved?.source === signature && Number.isSafeInteger(saved.count)
              ? Math.max(0, Math.min(units.length, saved.count)) : 0;
          record = {full, units, count}; page.segments.set(id, record);
        }
        if (options.reducedMotion || page.skip) record.count = record.units.length;
      }
      return status(key);
    }
    function status(key) {
      const page = get(key), records = page.order.map(id => page.segments.get(id));
      const pending = records.some(record => record.count < record.units.length);
      return {paused: page.paused||page.externallyPaused, stopped: page.stopped, pending, complete: !pending,
        total: records.length, completed: records.filter(record => record.count === record.units.length).length};
    }
    function advance(key, steps = 1) {
      const page = get(key);
      if (page.paused || page.externallyPaused || page.stopped) return null;
      const id = page.order.find(id => { const item = page.segments.get(id); return item.count < item.units.length; });
      if (id === undefined) return null;
      const record = page.segments.get(id), count = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
      if (!count) return null;
      record.count = Math.min(record.units.length, record.count + count);
      return {key: id, text: record.units.slice(0, record.count).join(''), boundary: record.count === record.units.length};
    }
    function visible(key, id) { const record = get(key).segments.get(id); return record ? record.units.slice(0, record.count).join('') : ''; }
    function pause(key) { get(key).paused = true; }
    function resume(key) { const page = get(key); if (!page.stopped) page.paused = false; }
    function showAll(key) {
      const page = get(key); page.skip = true; page.paused = false;
      for (const id of page.order) { const record = page.segments.get(id); record.count = record.units.length; }
    }
    function serialize() {
      return {pages: [...pages.values()].map(page => ({key: page.key, paused: page.paused, skip: page.skip,
        segments: page.order.map(id => {const record = page.segments.get(id); return {
          id: fingerprint(id), source: fingerprint(record.full), count: record.count};})}))};
    }
    return {sync, status, advance, visible, pause, resume, showAll, serialize};
  }

  function create(options = {}) {
    const win = options.window || host, doc = options.document || win?.document;
    const delay = options.delay ?? 34, storageKey = options.storageKey || 'dealpilot:result-display:v1';
    const clock = options.clock || {setTimeout: (...args) => setTimeout(...args), clearTimeout: value => clearTimeout(value)};
    let storage = options.storage;
    if (storage === undefined) { try { storage = win?.sessionStorage; } catch { storage = null; } }
    const cached = new Map(), models = new Map(), bound = new WeakSet();
    let mounted = null, timer = null, saveTimer = null, epoch = 0, destroyed = false, pageHidden = false;
    let motion;
    try { motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)'); } catch {}
    try {
      const saved = JSON.parse(storage?.getItem(storageKey) || 'null');
      if (Array.isArray(saved?.tasks)) for (const task of saved.tasks.slice(-20)) {
        if (typeof task?.id === 'string' && task.id.length <= 200) cached.set(task.id, task.state);
      }
    } catch {}
    function model(id) { if (!models.has(id)) models.set(id, createModel(cached.get(id))); return models.get(id); }
    function save() {
      if (saveTimer !== null) clock.clearTimeout(saveTimer);
      saveTimer = null;
      for (const [id, value] of models) { cached.delete(id); cached.set(id, value.serialize()); }
      while (cached.size > 20) { const id = cached.keys().next().value; cached.delete(id); if (mounted?.taskId !== id) models.delete(id); }
      try { storage?.setItem(storageKey, JSON.stringify({tasks: [...cached].map(([id, state]) => ({id, state}))})); } catch {}
    }
    function saveSoon() { if (saveTimer === null) saveTimer = clock.setTimeout(save, 800); }
    function cancelTick() { epoch++; if (timer !== null) clock.clearTimeout(timer); timer = null; }
    function currentPage() { return mounted?.panes.get(mounted.activeKey); }
    function renderControls() {
      if (!mounted) return;
      const controls = mounted.container.querySelector('[data-reveal-controls]');
      if (!controls) return;
      const state = model(mounted.taskId).status(mounted.activeKey), show = !!currentPage() && state.total > 0 && state.pending;
      controls.hidden = !show;
      controls.setAttribute('data-reveal-state', state.stopped ? 'stopped' : state.paused ? 'paused' : show ? 'playing' : 'complete');
      const pause = controls.querySelector('[data-reveal-action="toggle"]'), all = controls.querySelector('[data-reveal-action="all"]');
      if (pause) { pause.hidden = state.stopped; pause.textContent = state.paused ? '继续展示' : '暂停展示'; pause.setAttribute('aria-pressed', String(state.paused)); }
      if (all) all.textContent = state.stopped ? '查看已保存的完整结果' : '直接看完整结果';
      const label = controls.querySelector('[data-reveal-label]');
      if (label) label.textContent = state.stopped ? '已停止，完整结果保留' : state.paused ? '文字展示已暂停' : '已收到结果，正在逐字展示';
    }
    function paint(notify = false) {
      if (!mounted) return;
      const value = model(mounted.taskId);
      for (const [key, page] of mounted.panes) {
        const before = page.pane.scrollTop;
        const state = value.status(key);
        let activeCursor = false, changed = false;
        for (const [id, node] of page.nodes) {
          const text = value.visible(key, id);
          if (node.textContent !== text) { node.textContent = text; changed = true; }
          node.setAttribute('data-reveal-managed', 'true');
          const cursor = key === mounted.activeKey && !state.paused && !state.stopped && !activeCursor && text !== node.getAttribute('data-reveal-text');
          node.classList.toggle('is-revealing', cursor);
          if (cursor) activeCursor = true;
        }
        // Suppress unreached paragraph containers as well as empty text, so
        // borders, tinted notes and separators appear with their first word.
        for (const block of page.pane.querySelectorAll('[data-reveal-block]')) {
          block.hidden = ![...block.querySelectorAll('[data-reveal-key][data-reveal-text]')].some(node => node.textContent.trim());
        }
        page.pane.scrollTop = before;
        if (notify && changed) mounted.onAppend?.(key, page.pane);
      }
      renderControls();
    }
    function runnable() {
      if (!mounted || destroyed || doc?.hidden || pageHidden || motion?.matches || !currentPage()) return false;
      const state = model(mounted.taskId).status(mounted.activeKey);
      return state.pending && !state.paused && !state.stopped;
    }
    function schedule(wait = delay) {
      if (timer !== null || !runnable()) return;
      const ticket = epoch;
      timer = clock.setTimeout(() => {
        timer = null;
        if (ticket !== epoch || !runnable()) return;
        const change = model(mounted.taskId).advance(mounted.activeKey);
        if (change) { paint(true); saveSoon(); }
        schedule(change?.boundary ? 180 : delay);
      }, wait);
    }
    function mount(config) {
      if (destroyed || !config?.taskId || !config.container) return;
      cancelTick();
      if (mounted && mounted.taskId !== config.taskId) save();
      const panes = new Map(), value = model(config.taskId);
      for (const pane of config.container.querySelectorAll(config.paneSelector || '.platform-result')) {
        const key = pane.getAttribute('data-platform-key');
        if (!key) continue;
        const nodes = new Map(), segments = [];
        for (const node of pane.querySelectorAll('[data-reveal-key][data-reveal-text]')) {
          const id = node.getAttribute('data-reveal-key');
          if (nodes.has(id)) continue;
          nodes.set(id, node); segments.push({key: id, text: node.getAttribute('data-reveal-text')});
        }
        value.sync(key, segments, {paused:config.paused, stopped: config.stopped, reducedMotion: motion?.matches === true||config.completeInactive===true&&key!==config.activeKey});
        panes.set(key, {pane, nodes});
      }
      mounted = {...config, activeKey: config.activeKey || panes.keys().next().value, panes};
      if (!bound.has(config.container)) {
        bound.add(config.container);
        config.container.addEventListener('click', event => {
          const button = event.target.closest?.('[data-reveal-action]');
          if (!button || button.disabled || !mounted || !mounted.container.contains(button)) return;
          event.preventDefault(); event.stopPropagation();
          if (button.getAttribute('data-reveal-action') === 'all') showAll();
          else if (button.getAttribute('data-reveal-action') === 'toggle') toggle();
        });
      }
      paint(); saveSoon(); schedule();
    }
    function toggle() {
      if (!mounted) return;
      const value = model(mounted.taskId), key = mounted.activeKey;
      if (value.status(key).stopped) return;
      cancelTick();
      if (value.status(key).paused) value.resume(key); else value.pause(key);
      paint(); save(); schedule();
    }
    function showAll() {
      if (!mounted) return;
      cancelTick(); model(mounted.taskId).showAll(mounted.activeKey); paint(true); save();
    }
    function suspend() { cancelTick(); save(); mounted = null; }
    function forget(id) { if (mounted?.taskId === id) { cancelTick(); mounted = null; } models.delete(id); cached.delete(id); save(); }
    function visibility() { cancelTick(); if (doc?.hidden) save(); else schedule(); }
    function hide() { pageHidden = true; cancelTick(); save(); }
    function show() { pageHidden = false; schedule(); }
    function reduced() {
      cancelTick();
      if (motion?.matches && mounted) {
        const value = model(mounted.taskId);
        for (const [key, page] of mounted.panes) value.sync(key, [...page.nodes].map(([id, node]) => ({key: id, text: node.getAttribute('data-reveal-text')})), {stopped: mounted.stopped, reducedMotion: true});
        paint(true); save();
      }
      schedule();
    }
    doc?.addEventListener('visibilitychange', visibility);
    win?.addEventListener('pagehide', hide); win?.addEventListener('pageshow', show);
    motion?.addEventListener?.('change', reduced);
    function destroy() {
      suspend(); destroyed = true;
      doc?.removeEventListener('visibilitychange', visibility);
      win?.removeEventListener('pagehide', hide); win?.removeEventListener('pageshow', show);
      motion?.removeEventListener?.('change', reduced);
    }
    return {mount, suspend, forget, toggle, showAll, destroy};
  }
  return {splitDisplayUnits, appendNext, createModel, create};
});
