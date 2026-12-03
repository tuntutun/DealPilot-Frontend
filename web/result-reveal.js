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
    const restored = new Map(Array.isArray(snapshot?.pages) ? snapshot.pages.filter(page =>
      typeof page?.key === 'string' && page.key.length <= 200).map(page => [page.key, page]) : []);
    function get(key) {
      if (!pages.has(key)) {
        const saved = restored.get(key), seen = new Map();
        for (const item of Array.isArray(saved?.segments) ? saved.segments : []) {
          // Read old cursor snapshots as seen markers, never replay their prefix.
          if (typeof item?.id === 'string' && typeof item?.source === 'string' &&
              (item.received === true || item.seen === true || item.count > 0 || saved.skip === true)) {
            const marker = {id:item.id, source:item.source, seen:true};
            if (Number.isSafeInteger(item.length) && item.length >= 0) marker.length = item.length;
            seen.set(item.id + '|' + item.source, marker);
          }
        }
        pages.set(key, {key, paused:false, stopped:false, order:[], segments:new Map(), seen, received:new Map(seen)});
      }
      return pages.get(key);
    }
    function remember(page, id, record, force = false) {
      if (!force && record.count <= record.unseenAfter) return false;
      const marker = {id:fingerprint(id), source:fingerprint(record.full), length:record.units.length, seen:true};
      const key = marker.id + '|' + marker.source, first = !page.seen.has(key);
      page.seen.set(key, marker);
      return first;
    }
    function seenPrefix(page, id, units) {
      const hash = fingerprint(id);
      let length = 0;
      for (const marker of page.seen.values()) {
        if (marker.id === hash && marker.length > length && marker.length < units.length &&
            fingerprint(units.slice(0, marker.length).join('')) === marker.source) length = marker.length;
      }
      return length;
    }
    function sync(key, input, options = {}) {
      const page = get(key), existed = page.order.length > 0;
      // Shopping execution pause is unrelated to presenting already received text.
      page.stopped = options.stopped === true;
      page.order = [];
      for (const item of input) {
        const id = String(item.key), full = String(item.text ?? '');
        if (page.order.includes(id)) continue;
        page.order.push(id);
        let record = page.segments.get(id);
        if (!record || record.full !== full) {
          const units = splitDisplayUnits(full), seen = page.seen.has(fingerprint(id) + '|' + fingerprint(full));
          // Append only a genuinely new suffix. Changed facts (including decimal
          // corrections) replace their old version atomically in this live view.
          const append = record && record.units.every((unit,index) => units[index] === unit);
          const corrected = !!record && record.count > 0 && !append;
          const prefix = seenPrefix(page, id, units);
          const count = seen || corrected || options.reducedMotion || page.stopped && !existed
            ? units.length : append ? record.count : prefix;
          // A known prefix is not evidence that a newly appended sentence has
          // appeared. Mark this version only once its first new unit is visible.
          record = {full, units, count, unseenAfter:prefix};page.segments.set(id, record);
        }
        if (options.reducedMotion) record.count = record.units.length;
        if (record.count > 0) remember(page, id, record);
        // Receipt is persisted separately from this live view's reveal cursor.
        // After a restart all received text is existing history, even if the
        // process ended before the first animation frame or pagehide callback.
        const marker = {id:fingerprint(id), source:fingerprint(full), length:record.units.length, received:true};
        page.received.set(marker.id + '|' + marker.source, marker);
      }
      return status(key);
    }
    function status(key) {
      const page = get(key), records = page.order.map(id => page.segments.get(id));
      const pending = records.some(record => record.count < record.units.length);
      return {paused:page.paused, stopped:page.stopped, pending, complete:!pending,
        total:records.length, completed:records.filter(record => record.count === record.units.length).length};
    }
    function advance(key, steps = 1) {
      const page = get(key);
      if (page.paused || page.stopped) return null;
      const id = page.order.find(id => {const item=page.segments.get(id);return item.count < item.units.length;});
      if (id === undefined) return null;
      const record = page.segments.get(id), count = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
      if (!count) return null;
      record.count = Math.min(record.units.length, record.count + count);
      const first = remember(page,id,record);
      return {key:id, text:record.units.slice(0,record.count).join(''), boundary:record.count===record.units.length, first};
    }
    function visible(key,id) {const record=get(key).segments.get(id);return record?record.units.slice(0,record.count).join(''):'';}
    function pause(key) {get(key).paused=true;}
    function resume(key) {const page=get(key);if(!page.stopped)page.paused=false;}
    function showAll(key) {
      const page=get(key);page.paused=false;
      // Settle only this snapshot. A later unseen paragraph still gets one reveal.
      for (const id of page.order) {const record=page.segments.get(id);record.count=record.units.length;remember(page,id,record,true);}
    }
    function serialize() {
      // Keep markers for temporarily removed/reordered paragraphs too, without
      // persisting their text, numbers, or partial cursor.
      const saved = new Map(restored);
      for(const page of pages.values()) saved.set(page.key,{key:page.key,segments:[...page.received.values()]});
      return {pages:[...saved.values()]};
    }
    return {sync,status,advance,visible,pause,resume,showAll,serialize};
  }

  function create(options = {}) {
    const win = options.window || host, doc = options.document || win?.document;
    const delay = options.delay ?? 34, storageKey = options.storageKey || 'dealpilot:result-display:v1';
    const clock = options.clock || {setTimeout: (...args) => setTimeout(...args), clearTimeout: value => clearTimeout(value)};
    let storage = options.storage;
    if (storage === undefined) { try { storage = win?.localStorage; } catch {}
      if (!storage) { try { storage = win?.sessionStorage; } catch { storage = null; } } }
    const cached = new Map(), models = new Map(), bound = new WeakSet();
    let mounted = null, timer = null, saveTimer = null, epoch = 0, destroyed = false, pageHidden = false;
    let motion;
    try { motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)'); } catch {}
    try {
      const saved = JSON.parse(storage?.getItem(storageKey) || win?.sessionStorage?.getItem(storageKey) || 'null');
      if (Array.isArray(saved?.tasks)) for (const task of saved.tasks) {
        if (typeof task?.id === 'string' && task.id.length <= 200) cached.set(task.id, task.state);
      }
    } catch {}
    function model(id) { if (!models.has(id)) models.set(id, createModel(cached.get(id))); return models.get(id); }
    function save() {
      if (saveTimer !== null) clock.clearTimeout(saveTimer);
      saveTimer = null;
      for (const [id, value] of models) { cached.delete(id); cached.set(id, value.serialize()); }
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
    function paint(notify = false, animatePrice = notify) {
      if (!mounted) return;
      const value = model(mounted.taskId);
      for (const [key, page] of mounted.panes) {
        const before = page.pane.scrollTop;
        const state = value.status(key);
        let activeCursor = false, changed = false;
        for (const [id, node] of page.nodes) {
          const text = value.visible(key, id);
          if (node.textContent !== text) {
            node.textContent = text; changed = true;
            // Only an actual first-reveal tick animates a complete amount.
            // Mounting/history, corrections and show-all suppress this motion.
            if (animatePrice && !motion?.matches && node.getAttribute('data-brand-price') !== null && text && text === node.getAttribute('data-reveal-text')) {
              node.classList.add('brand-price-arriving');
              node.addEventListener?.('animationend', () => node.classList.remove('brand-price-arriving'), {once:true});
            }
          }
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
        if (change) { paint(true); if(change.first)save();else saveSoon(); }
        schedule(change?.boundary ? 180 : delay);
      }, wait);
    }
    function mount(config) {
      if (destroyed || !config?.taskId || !config.container) return;
      cancelTick();
      if (mounted && mounted.taskId !== config.taskId) finishMounted();
      else if(mounted && config.activeKey && mounted.activeKey !== config.activeKey) finishMounted(false);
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
        value.sync(key, segments, {stopped: config.stopped, reducedMotion: motion?.matches === true||config.completeInactive===true&&key!==config.activeKey});
        if (config.completeExisting === true) value.showAll(key);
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
      paint(); save(); schedule();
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
      cancelTick(); model(mounted.taskId).showAll(mounted.activeKey); paint(true, false); save();
    }
    function finishMounted(all = true) {
      if(!mounted)return;const value=model(mounted.taskId);
      for(const key of mounted.panes.keys())if(all||key===mounted.activeKey)value.showAll(key);
      paint();save();
    }
    function suspend() { cancelTick(); finishMounted(); save(); mounted = null; }
    function forget(id) { if (mounted?.taskId === id) { cancelTick(); mounted = null; } models.delete(id); cached.delete(id); save(); }
    function visibility() { cancelTick(); if (doc?.hidden) finishMounted(); else {paint();schedule();} }
    function hide() { pageHidden = true; cancelTick(); finishMounted(); save(); }
    function show() { pageHidden = false; paint();schedule(); }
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
