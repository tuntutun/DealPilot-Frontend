(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
  const json = value => JSON.stringify(value == null ? null : value, null, 2);
  const asText = value => typeof value === 'string' ? value : value == null ? '' : json(value);
  const codeBlock = value => `<pre class="code-block">${escape(asText(value))}</pre>`;
  const blank = message => `<div class="compact-empty">${escape(message)}</div>`;
  const pathId = value => encodeURIComponent(String(value));
  const list = value => Array.isArray(value) ? value : [];
  const labels = {new: '新建任务', live: '任务控制台', events: '事件与耗时', library: '经验库'};
  const platforms = {AUTO: '自动判断', ANY: '全部平台', JD: '京东', TAOBAO_FAMILY: '淘宝 / 天猫', UNKNOWN: '待确认'};
  const phases = [['DEMAND', '理解需求'], ['SEARCH', '搜索'], ['CANDIDATES', '候选'], ['CHOOSE', '选款'], ['DETAIL', '详情'], ['DETAIL_OFFER', '优惠'], ['USER_CART', '人工加购'], ['CART', '核价'], ['PLATFORM_REVIEW', '本平台策略'], ['COMPARE', '报价汇总'], ['DONE', '完成']];
  const statusNames = {QUEUED: '排队中', RUNNING: '运行中', ACTIVE: '运行中', PAUSED: '已暂停', WAITING_HUMAN: '等待你操作', HUMAN_WAIT: '等待你操作', WAITING_USER: '等待你操作', NEEDS_HUMAN: '等待你操作', DONE: '已完成', COMPLETED: '已完成', PARTIAL: '部分完成', FAILED: '失败', ERROR: '错误', CANCELLED: '已取消', CANCELED: '已取消', IDLE: '空闲', READY: '就绪', SUCCESS: '成功', UNAVAILABLE: '不可用', MODEL_UNREACHABLE: '角色模型调用失败', MODEL_OUTPUT_INVALID: '模型返回格式异常', NOT_TESTED: '角色模型待验证'};
  const experienceTypes = {prompt: '提示词', skill: '技能', navigation: '导航', model_rule: '模型规则'};
  const experienceStatuses = {draft: '草稿', session_verified: '会话已验证', active: '已启用', disabled: '已停用'};
  const hasCartQuote = task => task.result?.quote_status === 'verified' || (task.result?.quote_status == null && Object.values(task.context?.platform_reports || {}).some(r => r.cart_frame_ref && Number.isInteger(r.cart?.target_total_minor)));
  const taskState = task => task.result?.result_kind === 'GUIDED_SHOPPING' && task.status === 'COMPLETED' && !hasCartQuote(task) ? '已结束 · 核价未完成' : statusNames[task.status] || task.status;
  const terminal = status => ['DONE', 'COMPLETED', 'PARTIAL', 'FAILED', 'ERROR', 'CANCELLED', 'CANCELED'].includes(String(status).toUpperCase());
  const state = {
    view: 'new', tasks: [], task: null, taskId: null, taskToken: 0, roles: [], runtime: {}, archivedView: false, bulkArchiveBusy: false,
    events: new Map(), taskEvents: [], filterTaskEvents: [], eventCursor: 0, eventId: null,
    experiences: [], experience: null, experienceId: null, versions: [], experienceToken: 0,
    editing: null, revision: null, uploads: [], busyControls: new Set(), handoffNotes: new Map(), handoffQueries: new Map(), handoffUploads: new Map(),
    handoffSignature: '', manualObservations: new Map(), stream: null, streamRetry: null,
    streamFailures: 0, streamConnected: false, refreshTimer: null, online: false, pendingLibraryRefresh: false,
  };

  function safeLink(value) {
    try {
      const url = new URL(String(value), location.href);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch (_) { return null; }
  }

  function artifact(value) {
    try {
      if (!value || typeof value !== 'string') return null;
      const url = new URL(value, location.href);
      return url.origin === location.origin && url.pathname.startsWith('/artifacts/') && !url.username && !url.password ? url.pathname + url.search : null;
    } catch (_) { return null; }
  }

  function externalLink(value, title) {
    const url = safeLink(value);
    return url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(title || value)}</a>` : escape(title || value || '—');
  }

  function date(value, full = false) {
    if (value == null || value === '') return '—';
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return '时间未记录';
    return parsed.toLocaleString('zh-CN', full ? {hour12: false} : {month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false});
  }

  function duration(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms` : '未测量';
  }

  function money(value) {
    return typeof value === 'number' && Number.isFinite(value) ? `¥ ${(value / 100).toFixed(2)}` : '未核实';
  }

  function badge(value, tone) {
    const upper = String(value || '').toUpperCase();
    const color = tone || (['FAILED', 'ERROR', 'UNAVAILABLE'].includes(upper) ? 'red' : ['RUNNING', 'ACTIVE', 'START', 'QUEUED'].includes(upper) ? 'indigo' : /HUMAN|USER|PAUSED|PARTIAL|WAIT/.test(upper) ? 'orange' : ['SUCCESS', 'DONE', 'COMPLETED', 'READY', 'ACCEPTED'].includes(upper) ? 'teal' : '');
    return `<span class="badge ${color}">${escape(statusNames[upper] || value || '未记录')}</span>`;
  }

  function toast(message, error = false) {
    const node = document.createElement('div');
    node.className = `toast${error ? ' error' : ''}`;
    node.textContent = String(message);
    $('toast-region').append(node);
    setTimeout(() => node.remove(), error ? 9000 : 4500);
  }

  function setFeedback(id, message, error = false) {
    $(id).textContent = message;
    $(id).classList.toggle('error', error);
  }

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const method = options.method || 'GET';
    try {
      const response = await fetch(path, {method, signal: controller.signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: options.body === undefined ? {'Accept': 'application/json'} : {'Accept': 'application/json', 'Content-Type': 'application/json'},
        body: options.body === undefined ? undefined : JSON.stringify(options.body)});
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const error = new Error(body && (body.detail || body.error) || `本地服务返回 HTTP ${response.status}`);
        error.status = response.status;
        error.code = body && body.error;
        throw error;
      }
      if (body === null) throw new Error('本地服务未返回有效 JSON');
      $('last-sync').textContent = `同步于 ${date(Date.now())}`;
      return body;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(method === 'GET' ? '读取本地服务超时，请刷新重试。' : '操作响应未确认。请先刷新记录确认结果，再决定是否重试。');
      if (error instanceof TypeError) throw new Error(method === 'GET' ? '无法连接本地服务，请确认服务已启动。' : '操作响应未确认。请先刷新记录确认结果，再决定是否重试。');
      throw error;
    } finally { clearTimeout(timeout); }
  }

  async function run(operation) {
    try { await operation(); } catch (error) { toast(error.message || String(error), true); }
  }

  function showView(view, updateHash = true) {
    if (!Object.prototype.hasOwnProperty.call(labels, view)) view = 'new';
    state.view = view;
    document.querySelectorAll('.view').forEach(node => node.classList.toggle('hidden', node.id !== `view-${view}`));
    document.querySelectorAll('.nav-item').forEach(node => {
      const active = node.dataset.view === view;
      node.classList.toggle('active', active);
      if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
    });
    $('view-label').textContent = labels[view];
    if (updateHash) history.replaceState(null, '', `#${view}${view === 'live' && state.taskId ? `?task=${pathId(state.taskId)}` : ''}`);
    if (view === 'events') renderEvents();
    if (view === 'library') renderLibrary();
  }

  function roleName(id) { return (state.roles.find(role => role.id === id) || {}).name || id || '引擎'; }
  function taskTitle(task) {
    const input = task && task.input || {};
    return input.text || input.url || (list(input.images).length ? `${input.images.length} 张商品图片` : '未命名任务');
  }
  function taskById(id) { return state.tasks.find(task => task.id === id); }

  function updateTask(task) {
    if (!task || !task.id) return;
    const index = state.tasks.findIndex(entry => entry.id === task.id);
    if (index < 0) state.tasks.unshift(task);
    else if ((task.revision || 0) >= (state.tasks[index].revision || 0)) state.tasks[index] = task;
    if (state.taskId === task.id && (!state.task || (task.revision || 0) >= (state.task.revision || 0))) state.task = task;
  }

  function renderTasks() {
    const active = state.tasks.filter(task => !task.archived_at), archived = state.tasks.filter(task => task.archived_at);
    const visible = state.archivedView ? archived : active;
    $('task-count').textContent = String(active.length);
    $('toggle-archived').textContent = state.archivedView ? '返回任务' : `已归档 (${archived.length})`;
    $('toggle-archived').setAttribute('aria-pressed', String(state.archivedView));
    $('archive-ended').disabled = state.bulkArchiveBusy || !active.some(task => terminal(task.status));
    $('archive-ended').classList.toggle('hidden', state.archivedView);
    $('recent-tasks').innerHTML = visible.length ? visible.map(task => `<div class="recent-task-row"><button class="recent-task${task.id === state.taskId ? ' selected' : ''}" data-task-id="${escape(task.id)}" title="${escape(taskTitle(task))}"><span class="recent-task-text"><span class="recent-task-name">${escape(taskTitle(task).slice(0, 70))}</span><span class="recent-task-meta"><span>${task.archived_at ? '已归档 · ' : ''}${escape(taskState(task))}</span><time>${escape(date(task.created_at))}</time></span></span></button><button class="task-row-action" data-task-archive="${escape(task.id)}" title="${task.archived_at ? '恢复到任务列表' : terminal(task.status) ? '清除到归档，可恢复' : '停止执行并归档，可恢复'}" aria-label="${task.archived_at ? '恢复' : '清除'}任务：${escape(taskTitle(task))}"${state.busyControls.has(task.id) ? ' disabled' : ''}>${task.archived_at ? '恢复' : '清除'}</button></div>`).join('') : `<p class="sidebar-empty">${state.archivedView ? '暂无归档任务。' : '暂无任务。清除的任务可在“已归档”中恢复。'}</p>`;
    const selected = $('event-task').value;
    $('event-task').innerHTML = '<option value="">全部任务</option>' + state.tasks.map(task => `<option value="${escape(task.id)}">${escape(taskTitle(task).slice(0, 44))} · ${escape(task.id.slice(0, 8))}</option>`).join('');
    $('event-task').value = selected;
  }

  async function loadTasks() {
    const tasks = await api('/api/tasks?archived=all');
    state.tasks = list(tasks);
    if (state.taskId) {
      const selected = taskById(state.taskId);
      if (selected && (!state.task || (selected.revision || 0) >= (state.task.revision || 0))) state.task = selected;
    } else if (state.tasks.some(task => !task.archived_at)) {
      state.task = state.tasks.find(task => !task.archived_at);
      state.taskId = state.task.id;
      loadTaskEvents(state.taskId).catch(() => {});
    }
    renderTasks();
    renderLive();
  }

  async function archiveTask(id) {
    const task = taskById(id);
    if (!task || state.busyControls.has(id)) return;
    const restoring = Boolean(task.archived_at);
    state.busyControls.add(id);
    renderTasks(); renderLive();
    try {
      updateTask(await api(`/api/tasks/${pathId(id)}/${restoring ? 'restore' : 'archive'}`, {method: 'POST', body: {}}));
      if (!restoring && state.taskId === id) {
        state.taskId = null; state.task = null; state.taskEvents = []; ++state.taskToken;
        if (state.view === 'live') history.replaceState(null, '', '#live');
      }
      await loadTasks();
      toast(restoring ? '已恢复到任务列表，未自动运行。' : '已清除到归档，可随时恢复。');
    } finally { state.busyControls.delete(id); renderTasks(); renderLive(); }
  }

  async function archiveEnded() {
    if (state.bulkArchiveBusy) return;
    state.bulkArchiveBusy = true; renderTasks();
    try {
      const result = await api('/api/tasks/archive-ended', {method: 'POST', body: {}});
      if (list(result.archived_ids).includes(state.taskId)) {
        state.taskId = null; state.task = null; state.taskEvents = []; ++state.taskToken;
        if (state.view === 'live') history.replaceState(null, '', '#live');
      }
      await loadTasks();
      toast(`已归档 ${list(result.archived_ids).length} 条已结束任务。`);
    } finally { state.bulkArchiveBusy = false; renderTasks(); renderLive(); }
  }

  async function selectTask(id, navigate = true) {
    state.taskId = id;
    state.task = taskById(id) || null;
    state.taskEvents = [];
    const token = ++state.taskToken;
    if (navigate) showView('live');
    renderTasks();
    renderLive();
    const results = await Promise.allSettled([api(`/api/tasks/${pathId(id)}`), loadTaskEvents(id), loadRoles(id)]);
    if (token !== state.taskToken || state.taskId !== id) return;
    if (results[0].status === 'fulfilled') updateTask(results[0].value);
    else toast(results[0].reason.message, true);
    if (results[1].status === 'rejected') toast(results[1].reason.message, true);
    renderTasks();
    renderLive();
  }

  async function refreshSelected() {
    const id = state.taskId;
    if (!id) return;
    const task = await api(`/api/tasks/${pathId(id)}`);
    updateTask(task);
    if (id === state.taskId) { renderTasks(); renderLive(); }
  }

  function renderUploads() {
    $('image-previews').innerHTML = state.uploads.map(item => `<div class="image-preview"><img src="${escape(item.url)}" alt="${escape(item.file.name)}"><button type="button" class="remove-image" data-remove-image="${escape(item.id)}" aria-label="移除 ${escape(item.file.name)}">×</button></div>`).join('');
  }

  function addFiles(files) {
    const acceptedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    let total = state.uploads.reduce((sum, item) => sum + item.file.size, 0);
    const errors = [];
    for (const file of Array.from(files || [])) {
      if (state.uploads.length >= 8) { errors.push('最多上传 8 张图片'); break; }
      if (!acceptedTypes.has(file.type)) { errors.push(`${file.name}：仅支持 PNG、JPEG、WebP`); continue; }
      if (file.size > 8 * 1024 * 1024 || file.size === 0) { errors.push(`${file.name}：图片须为 1 字节至 8 MiB`); continue; }
      if (total + file.size > 16 * 1024 * 1024) { errors.push('图片总大小不能超过 16 MiB'); continue; }
      total += file.size;
      state.uploads.push({id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, url: URL.createObjectURL(file)});
    }
    $('task-images').value = '';
    renderUploads();
    if (errors.length) setFeedback('task-form-feedback', errors.join('；'), true);
    else setFeedback('task-form-feedback', `已选 ${state.uploads.length} 张图片，合计 ${(total / 1024 / 1024).toFixed(1)} MiB。`);
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({name: file.name, type: file.type, data: String(reader.result).split(',')[1]});
      reader.onerror = () => reject(new Error(`无法读取图片：${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  async function submitTask(event) {
    event.preventDefault();
    if (!$('task-form').reportValidity()) return;
    const text = $('task-text').value.trim(), url = $('task-url').value.trim();
    if (!text && !url && !state.uploads.length) { setFeedback('task-form-feedback', '请填写商品文字、链接，或上传至少一张图片。', true); return; }
    if (url && !safeLink(url)) { setFeedback('task-form-feedback', '商品链接需为不含账号密码的 HTTP(S) 地址。', true); return; }
    const quantity = Number($('task-quantity').value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) return;
    const button = $('submit-task');
    button.disabled = true;
    button.textContent = '正在创建…';
    try {
      const images = await Promise.all(state.uploads.map(item => readFile(item.file)));
      const task = await api('/api/tasks', {method: 'POST', body: {text, url, quantity, images,
        source_platform: new FormData($('task-form')).get('source_platform') || 'AUTO', requirements: $('task-requirements').value.trim()}});
      updateTask(task);
      state.uploads.forEach(item => URL.revokeObjectURL(item.url));
      state.uploads = [];
      $('task-form').reset();
      renderUploads();
      setFeedback('task-form-feedback', '任务已创建。规格将以你在手机上的实际选择为准。');
      await selectTask(task.id);
      toast('任务已提交，执行情况将显示在控制台。');
    } catch (error) {
      setFeedback('task-form-feedback', error.message, true);
      loadTasks().catch(() => {});
    } finally { button.disabled = false; button.textContent = '创建并开始 →'; }
  }

  async function loadRoles(taskId = state.taskId) {
    const roles = await api('/api/roles' + (taskId ? `?task_id=${encodeURIComponent(taskId)}` : ''));
    if (taskId !== state.taskId) return;
    state.roles = Array.isArray(roles) ? roles : Object.values(roles || {});
    for (const id of ['event-role', 'library-role', 'experience-role']) {
      const selected = $(id).value;
      $(id).innerHTML = `<option value="${id === 'experience-role' ? 'all' : ''}">全部角色</option>` + state.roles.map(role => `<option value="${escape(role.id)}">${escape(role.name)}</option>`).join('');
      $(id).value = selected || (id === 'experience-role' ? 'all' : '');
    }
    renderRoles();
  }

  async function loadHealth() {
    try {
      const health = await api('/api/health');
      state.online = true;
      $('connection-dot').className = 'status-dot';
      $('connection-label').textContent = '本地服务已连接';
      $('server-version').textContent = health.version ? `v${health.version}` : '';
      $('connection-banner').classList.add('hidden');
      state.runtime = health.runtime || {};
      renderRuntime();
    } catch (error) {
      state.online = false;
      $('connection-dot').className = 'status-dot error';
      $('connection-label').textContent = '服务未连接';
      $('connection-banner').textContent = error.message;
      $('connection-banner').classList.remove('hidden');
      throw error;
    }
  }

  async function loadStatus() {
    state.runtime = await api('/api/status');
    renderRuntime();
  }

  function renderRuntime() {
    const runtime = state.runtime || {}, engine = runtime.engine || {}, device = runtime.device || {};
    const engineState = typeof engine === 'string' ? engine : engine.status || engine.state || (engine.last_error ? 'MODEL_UNREACHABLE' : engine.available === false ? 'UNAVAILABLE' : engine.authenticated === false ? '待登录' : list(engine.active_roles).length ? 'RUNNING' : engine.ready === true ? 'READY' : engine.available === true ? 'NOT_TESTED' : '');
    $('engine-status').textContent = engineState ? `引擎 · ${statusNames[String(engineState).toUpperCase()] || engineState}` : '引擎状态未提供';
    $('engine-status').title = typeof engine === 'object' && engine.last_error ? engine.last_error : '就绪状态以真实角色调用结果为准';
    const devices = Array.isArray(device) ? device : list(device.devices);
    const selected = devices.find(item => item.serial === device.serial) || devices.find(item => item.state === 'device') || {};
    const serial = device.serial || selected.serial;
    const ready = device.connected === true || device.ready === true || device.available === true || device.state === 'device' || selected.state === 'device';
    $('device-dot').className = `status-dot${ready ? '' : device.error || device.available === false ? ' error' : ' pending'}`;
    $('device-label').textContent = ready ? device.model || selected.model || serial || 'ADB 已连接' : device.error ? '设备不可用' : '等待 ADB 设备';
    $('device-dialog-content').innerHTML = `<p class="small muted">此处显示服务返回的实时状态；查看状态不会执行手机操作。</p><h3 class="detail-section-label">引擎与调度</h3>${codeBlock(engine)}<h3 class="detail-section-label">USB 设备</h3>${codeBlock(device)}<h3 class="detail-section-label">活动任务</h3>${codeBlock(runtime.active_task_id || null)}`;
    renderRoles();
  }

  function renderLive() {
    const task = state.task;
    $('live-empty').classList.toggle('hidden', Boolean(task));
    $('live-content').classList.toggle('hidden', !task);
    $('task-export').classList.toggle('hidden', !task);
    if (!task) return;
    const busy = state.busyControls.has(task.id), done = terminal(task.status), manual = Boolean(task.manual_request);
    const paused = task.status === 'PAUSED', archived = Boolean(task.archived_at);
    $('live-task-id').textContent = task.id;
    $('live-created').textContent = `创建于 ${date(task.created_at)}`;
    $('live-task-title').textContent = taskTitle(task);
    $('live-subtitle').textContent = `本次任务的实际输入、设备证据与角色记录 · 修订 ${task.revision || 0}`;
    $('live-status').innerHTML = archived ? badge('已归档') : badge(manual && !done && !paused ? 'WAITING_HUMAN' : task.result?.quote_status === 'incomplete' ? '已结束 · 核价未完成' : task.status, task.result?.quote_status === 'incomplete' ? 'orange' : undefined);
    $('task-export').href = `/api/tasks/${pathId(task.id)}/export`;
    $('pause-task').classList.toggle('hidden', archived || done || paused || manual);
    $('resume-task').classList.toggle('hidden', archived || (!paused && task.status !== 'ERROR'));
    $('resume-task').textContent = task.status === 'ERROR' ? '从中断处重试' : '恢复运行';
    $('cancel-task').classList.toggle('hidden', archived || done);
    const flow = (task.context || {}).runtime || {};
    const canReselect = !archived && !done && ['open_candidate', 'detail_offer'].includes(flow.stage) && list((task.context || {})[String(flow.side || 'SOURCE').toLowerCase() + '_candidates']).length > 0;
    $('reselect-task').classList.toggle('hidden', !canReselect);
    $('archive-task').textContent = archived ? '恢复到列表' : done ? '清除任务' : '停止并清除';
    for (const id of ['pause-task', 'resume-task', 'cancel-task', 'archive-task', 'reselect-task']) $(id).disabled = busy;
    const guided = task.context?.guided;
    $('observe-device').disabled = archived || Boolean(guided);
    $('observe-device').classList.toggle('hidden', Boolean(guided));
    $('task-meta').innerHTML = `<span>当前平台<strong>${escape(platforms[task.platform] || task.platform || '待判断')}</strong></span><span>当前侧<strong>${task.side === 'TARGET' ? '目标平台' : task.side === 'SOURCE' ? '来源平台' : escape(task.side || '—')}</strong></span><span>数量<strong>${escape(task.input && task.input.quantity || '—')}</strong></span><span>最后更新<strong>${escape(date(task.updated_at))}</strong></span>`;
    const route = guided ? [['DEMAND','AI 联网理解需求'],['SEARCH','AI 站内搜索'],['CHOOSE','在平台选品'],['DETAIL_OFFER','查看优惠'],['USER_CART','选择购买规格'],['CART','勾选与核价'],['DONE','购买建议']] : phases;
    const phaseIndex = route.findIndex(([id]) => id === task.phase);
    $('phase-rail').innerHTML = route.map(([id, title], index) => `<span class="phase-step${index === phaseIndex ? ' active' : index < phaseIndex ? ' complete' : ''}"${index === phaseIndex ? ' aria-current="step"' : ''}>${escape(title)}</span>`).join('');
    renderObservation();
    renderSubmittedInput(task.input || {});
    renderHandoff();
    renderComparison();
    renderRoles();
    const events = selectedEvents().slice(-6).reverse();
    $('recent-activity').innerHTML = events.length ? `<div class="activity-list">${events.map(event => `<button class="activity-item" data-open-event="${escape(event.id)}"><span class="activity-kind">${escape(event.kind)}</span><div><strong>${escape(event.message || roleName(event.role))}</strong><time>${escape(date(event.timestamp))}${event.duration_ms == null ? '' : ` · ${escape(duration(event.duration_ms))}`}</time></div></button>`).join('')}</div>` : blank('暂无事件。创建后的调度、观察与人工交接会在这里记录。');
  }

  function selectedObservation() {
    const task = state.task;
    if (!task) return null;
    const stored = task.context && task.context.latest_observation;
    const manual = state.manualObservations.get(task.id);
    if (manual && (!stored || (manual.captured_at_ms || Date.parse(manual.captured_at) || manual.attempted_at_ms || 0) >= (stored.captured_at_ms || Date.parse(stored.captured_at) || 0))) return manual;
    return stored || null;
  }

  function observationAge() {
    const observation = selectedObservation();
    const captured = observation && (observation.captured_at_ms || Date.parse(observation.captured_at));
    if (!captured || !Number.isFinite(captured)) { $('observation-freshness').textContent = '未观察'; return; }
    const seconds = Math.max(0, Math.floor((Date.now() - captured) / 1000));
    $('observation-freshness').textContent = seconds < 60 ? `${seconds} 秒前采集` : `${Math.floor(seconds / 60)} 分钟前采集`;
  }

  function renderObservation() {
    const observation = selectedObservation();
    const signature = `${state.taskId}:${JSON.stringify(observation)}`;
    if (signature === state.observationSignature) { observationAge(); return; }
    state.observationSignature = signature;
    const url = observation && observation.ok !== false && artifact(observation.screenshot_url);
    const captured = observation && (observation.captured_at || observation.captured_at_ms);
    const wrongTask = observation && observation.task_id && observation.task_id !== state.taskId;
    if (url && !wrongTask) {
      $('device-screen').innerHTML = `<a href="${escape(url)}" target="_blank" rel="noopener" aria-label="打开原始设备截图"><img src="${escape(url)}" alt="任务 ${escape(state.taskId)} 的设备画面，采集于 ${escape(date(captured, true))}"></a>`;
      const image = $('device-screen').querySelector('img');
      image.addEventListener('error', () => { $('device-caption').textContent = '截图文件读取失败，请刷新观察；没有替换为历史图片。'; }, {once: true});
      $('device-caption').textContent = [observation.width && observation.height ? `${observation.width} × ${observation.height}` : '', observation.package || observation.foreground && observation.foreground.package || '', observation.tree && observation.tree.status ? `树：${observation.tree.status}` : ''].filter(Boolean).join(' · ');
    } else if (observation && observation.native_state && !wrongTask && observation.ok !== false) {
      const labels = list(observation.targets).map(target => target.text).filter(Boolean).slice(0, 10);
      const evidence = artifact(observation.state_url);
      $('device-screen').innerHTML = `<div class="screenshot-empty"><strong>已取得当前页面状态</strong><p>界面可见文字：</p><ul>${labels.map(label => `<li>${escape(String(label).slice(0, 100))}</li>`).join('')}</ul>${evidence ? `<a href="${escape(evidence)}" target="_blank" rel="noopener">查看原始页面证据</a>` : ''}</div>`;
      $('device-caption').textContent = '当前步骤使用页面控件证据。需要查看截图时，可点击下方刷新按钮。';
    } else {
      $('device-screen').innerHTML = `<div class="screenshot-empty"><strong>${observation && observation.ok === false ? '本次观察失败' : '尚无本任务设备画面'}</strong><p>${escape(wrongTask ? '设备证据属于其他任务，已停止展示。' : observation && (observation.detail || observation.error) || '运行器完成采集后，原始截图会显示在这里。')}</p></div>`;
      $('device-caption').textContent = '仅展示与本任务关联的真实截图。';
    }
    $('observation-time').textContent = captured ? date(captured, true) : '—';
    observationAge();
  }

  async function observeDevice() {
    const id = state.taskId;
    if (!id) { toast('请先选择任务。'); return; }
    $('observe-device').disabled = true;
    try {
      const observation = await api('/api/device/observe', {method: 'POST', body: {task_id: id}});
      state.manualObservations.set(id, {...observation, attempted_at_ms: Date.now()});
      if (id === state.taskId) renderObservation();
      if (observation.ok === false) throw new Error(observation.detail || observation.error || '观察失败');
      refreshSelected().catch(() => {});
    } finally { $('observe-device').disabled = false; }
  }

  function renderSubmittedInput(input) {
    const signature = `${state.taskId}:${JSON.stringify(input)}`;
    if (signature === state.inputSignature) return;
    state.inputSignature = signature;
    const images = list(input.images).map(image => ({image, url: artifact(image.url || image.screenshot_url)})).filter(item => item.url);
    $('submitted-input').innerHTML = `${input.text ? `<div><span class="input-key">商品线索</span><p>${escape(input.text)}</p></div>` : ''}${input.url ? `<div><span class="input-key">商品链接</span><p>${externalLink(input.url)}</p></div>` : ''}<div><span class="input-key">购买基准</span><p>${escape(platforms[input.source_platform] || input.source_platform || '自动判断')} · 数量 ${escape(input.quantity == null ? '未提供' : input.quantity)}</p></div>${input.requirements ? `<div><span class="input-key">规格与要求</span><p>${escape(input.requirements)}</p></div>` : ''}${images.length ? `<div class="submitted-images">${images.map(({image, url}) => `<a href="${escape(url)}" target="_blank" rel="noopener"><img src="${escape(url)}" alt="${escape(image.name || '本次上传的商品图片')}"></a>`).join('')}</div>` : ''}`;
  }

  function handoffKey() {
    return state.task ? `${state.task.id}:${JSON.stringify(state.task.manual_request || {})}` : '';
  }

  function attributeText(value) {
    if (Array.isArray(value)) return value.map(entry => typeof entry === 'object' && entry ? `${entry.key || entry.name || ''}${entry.value == null ? '' : `：${asText(entry.value)}`}` : asText(entry)).join(' · ');
    if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}：${asText(item)}`).join(' · ');
    return asText(value);
  }

  function renderHandoff() {
    const task = state.task;
    if (!task) return;
    const request = task.manual_request, busy = state.busyControls.has(task.id) || task.status === 'PAUSED', done = terminal(task.status);
    if (task.context?.guided) {
      const guide = task.context.guided, invitation = request || guide.result_actions;
      const panel = $('handoff-panel');
      if (request?.type === 'guided_demand' && task.status === 'HUMAN_WAIT' && !task.archived_at) {
        const signature = JSON.stringify([task.id, request.id, busy]);
        if (state.handoffSignature === signature) return;
        state.handoffSignature = signature;
        const review = request.review || {};
        const rows = [
          ['想买的商品', review.product],
          ['购买要求', attributeText(review.requirements)],
          ['待确定', attributeText(review.unknowns)],
          ['购物平台', platforms[request.platform] || request.platform],
          [review.url ? '将打开的商品链接' : '将输入的站内搜索词', review.url || review.query],
        ].filter(([, value]) => value);
        const confirm = list(request.buttons).find(item => ['confirm_search', 'confirm_link'].includes(item.id));
        const button = (id, label, style) => '<button class="button '+style+'" data-guided="'+escape(id)+'" data-invitation="'+escape(request.id)+'"'+(busy?' disabled':'')+'>'+escape(label)+'</button>';
        panel.classList.add('needs-human');
        panel.innerHTML = '<h2>确认本次购买需求</h2><p>联网识别已完成。请核对后再打开购物 App。</p>'+
          rows.map(([label, value]) => '<p><strong>'+escape(label)+'</strong> '+escape(value)+'</p>').join('')+
          (confirm ? button(confirm.id, confirm.label, 'primary') : '')+
          (list(request.buttons).some(item => item.id === 'revise_demand') ? '<details class="handoff-note"><summary>修改需求</summary><label for="guided-correction" class="field-label">需要调整什么？</label>'+
          '<textarea id="guided-correction" rows="2" maxlength="2000" placeholder="例如：选 512GB，在京东搜"></textarea>'+
          button('revise_demand', '提交修改，重新识别', 'secondary')+'</details>' : '');
        return;
      }
      state.handoffSignature = '';
      const choices = list(invitation?.buttons).filter(item => ['finish','compare','refresh','stop_observing'].includes(item.id));
      panel.classList.toggle('needs-human', Boolean(request) && !done);
      const heading = task.status === 'ERROR' ? '任务已中断' : task.status === 'PAUSED' ? '已暂停' : done ? '购买建议' : request?.title || '当前进度';
      const message = task.status === 'ERROR' ? asText(task.error) : request?.instructions || guide.message || 'AI 正在联网理解购买需求';
      panel.innerHTML = '<h2>'+escape(heading)+'</h2><p>'+escape(message)+'</p>'+
        (request?.type === 'guided_shop' && list(request.buttons).length > 0 && !done && !busy ? '<p>请使用购物 App 的悬浮窗交接，隐藏后可以从通知栏恢复。</p>' : '')+
        choices.map(item => '<button class="button secondary" data-guided="'+escape(item.id)+'" data-invitation="'+escape(invitation.id)+'"'+(busy?' disabled':'')+'>'+escape(item.label)+'</button>').join('');
      return;
    }
    const reviewFeedback = CartQuoteReview.forTask(task);
    const offer = (task.context || {})[String(task.side || 'SOURCE').toLowerCase() + '_detail_offer_progress'] || {};
    const offerTitles = {ENTRY_READ: '正在读取详情优惠', PANEL_PENDING: '正在确认优惠面板是否打开', PANEL_OBSERVED: '正在读取优惠条款', TERMS_SAVED: '当前条款已读取', CLOSING_PANEL: '正在关闭优惠面板', VERIFYING_DETAIL: '已关闭优惠，正在确认商品详情', DETAIL_PAGE_RESTORED: '已返回商品详情，准备选择规格并加购'};
    const signature = `${task.id}:${task.status}:${task.phase}:${offer.stage}:${busy}:${JSON.stringify(request)}:${JSON.stringify(reviewFeedback)}:${asText(task.error)}`;
    if (signature === state.handoffSignature) return;
    state.handoffSignature = signature;
    const panel = $('handoff-panel');
    panel.classList.toggle('needs-human', Boolean(request) && !done);
    if (!request || done) {
      const title = task.error ? '任务遇到问题' : done ? '任务已结束' : task.status === 'PAUSED' ? '任务已暂停' : task.phase === 'DETAIL_OFFER' ? offerTitles[offer.stage] || '正在读取详情优惠' : '运行器处理中';
      panel.innerHTML = `<div class="handoff-header"><span class="handoff-symbol" aria-hidden="true">${task.error ? '!' : done ? '✓' : '↳'}</span><div><h2>${title}</h2><p>${escape(task.error ? asText(task.error) : done ? '可查看报价、结果与完整事件。' : task.status === 'PAUSED' ? '点击“恢复运行”后才会继续。' : '只有需要你操作时才会明确交接；此处不代替执行记录。')}</p></div></div>`;
      return;
    }
    const options = list(request.options), choose = request.type === 'choose_candidate';
    if (request.type === 'platform_quote_decision') {
      const context = task.context || {}, source = task.side === 'SOURCE';
      const next = platforms[context.target_platform] || '其他平台';
      panel.innerHTML = `<div class="handoff-header"><span class="handoff-symbol">✓</span><div><h2>本平台核价完成</h2><p>报价与策略已展示。由你决定结束还是继续比价。</p></div></div><div class="handoff-actions"><button class="button secondary" data-platform-decision="finish_platform"${busy ? ' disabled' : ''}>${source ? '结束，保留本平台结果' : '完成本次比价'}</button>${source && !context.target_quote ? `<button class="button primary" data-platform-decision="compare_next"${busy ? ' disabled' : ''}>继续${escape(next)}比价</button>` : ''}</div>`;
      return;
    }
    const key = handoffKey(), note = state.handoffNotes.get(key) || '';
    if (request.type === 'choose_product_goal' || request.type === 'clarify' && task.context?.runtime?.stage === 'demand') {
      const query = state.handoffQueries.has(key) ? state.handoffQueries.get(key) : task.input?.text || '';
      panel.innerHTML = ProductProposal.render(request, {busy, note, query});
      panel.innerHTML += HandoffSupplement.render(state.handoffUploads.get(key), {busy});
      return;
    }
    panel.innerHTML = `<div class="handoff-header"><span class="handoff-symbol" aria-hidden="true">↳</span><div><h2>${escape(request.title || '需要你确认')}</h2><p>${escape(asText(reviewFeedback ? reviewFeedback.headline : request.instructions || '请按本次要求完成操作，再明确继续。'))}</p></div></div><div class="handoff-state-meta"><span>${escape(platforms[request.platform] || request.platform || '')}</span><span>设备自动操作已交还人工</span></div>${CartQuoteReview.render(reviewFeedback)}${choose ? `<div class="candidate-list">${options.length ? options.map((option, index) => `<article class="candidate-card"><span class="candidate-rank">${index + 1}</span><div class="candidate-body"><h3 class="candidate-title">${escape(option.title || option.id)}</h3><p class="candidate-shop">${escape(option.shop || '店铺未识别')}</p>${option.attributes || option.visible_attributes ? `<p class="candidate-attributes">${escape(attributeText(option.attributes || option.visible_attributes))}</p>` : ''}<p class="candidate-reason">${escape(option.reason || '')}</p><div><span class="candidate-price">${escape(option.price_text || '价格未记录')}</span>${typeof option.score === 'number' ? ` <span class="candidate-score">相关度 ${escape(option.score)}</span>` : ''}</div></div><button class="button secondary" data-choose-candidate="${escape(option.id)}"${busy ? ' disabled' : ''}>选这款</button></article>`).join('') : blank('候选列表为空，暂时无法选择。请查看事件并联系运行器处理。')}</div>` : ''}<div class="handoff-note"><label for="handoff-note" class="field-label">${request.type === 'clarify' ? '你的补充' : '补充说明'} <span class="optional">${request.type === 'clarify' ? '请填写后继续' : '可选'}</span></label><textarea id="handoff-note" rows="2" maxlength="10000" placeholder="${request.type === 'clarify' ? '填写运行器需要澄清的信息' : '记录手机上已完成的操作或发现的问题'}">${escape(note)}</textarea></div>${choose ? '<p class="small muted">选择会按本次候选 ID 恢复任务；需要改规格与加购时仍会再次明确交接。</p>' : `<div class="handoff-actions"><span class="small">请先在手机上完成上方要求。</span><button class="button primary" id="continue-task"${busy ? ' disabled' : ''}>${request.type === 'clarify' ? '提交补充并继续' : '已完成，继续任务'}</button></div>`}`;
    if (!choose) {
      panel.innerHTML += HandoffSupplement.render(state.handoffUploads.get(key), {busy});
      const button = $('continue-task');
      if (button) button.textContent = note.trim() || (state.handoffUploads.get(key) || []).length ? '理解补充并继续' : button.textContent;
    }
  }

  async function controlTask(action, candidateId) {
    const task = state.task;
    if (!task || state.busyControls.has(task.id)) return;
    const note = state.handoffNotes.get(handoffKey()) || '';
    const supplementKey = handoffKey(), supplementFiles = state.handoffUploads.get(supplementKey) || [];
    let directPayload;
    if (action === 'direct_search') {
      try { directPayload = ProductProposal.directSearchPayload($('direct-search-query')?.value, note); }
      catch (error) { toast(error.message, true); $('direct-search-query')?.focus(); return; }
    }
    if (action === 'continue' && task.manual_request && task.manual_request.type === 'clarify' && !note.trim() && !supplementFiles.length) { toast('请先填写补充说明或上传截图。', true); $('handoff-note').focus(); return; }
    if (action === 'continue' && task.manual_request?.type === 'choose_product_goal' && !note.trim() && !supplementFiles.length) { toast('请选择商品目标，或补充文字、截图后重新检索。', true); $('handoff-note').focus(); return; }
    if ((action === 'choose' || action === 'continue' || action === 'direct_search') && !task.manual_request) { toast('当前没有待处理的人工请求，请刷新任务。', true); return; }
    state.busyControls.add(task.id);
    renderLive();
    try {
      const goalChoice = action === 'choose' && task.manual_request?.type === 'choose_product_goal';
      const payload = directPayload || (goalChoice ? ProductProposal.selectionPayload(task.manual_request, candidateId, note) : {action, note});
      if (action === 'continue' && supplementFiles.length) payload.images = await Promise.all(supplementFiles.map(item => readFile(item.file)));
      if (action === 'finish_platform' || action === 'compare_next') payload.quote_id = task.context?.[String(task.side || 'SOURCE').toLowerCase() + '_quote']?.id;
      if (candidateId && !goalChoice) payload.candidate_id = candidateId;
      const updated = await api(`/api/tasks/${pathId(task.id)}/control`, {method: 'POST', body: payload});
      updateTask(updated);
      if (action === 'continue') state.handoffUploads.delete(supplementKey);
      renderTasks();
      await loadTaskEvents(task.id);
      toast({pause: '已请求暂停', resume: '已请求恢复运行', cancel: '已请求取消任务', reselect: '已返回本轮候选', choose: '已提交所选候选', continue: '已提交继续指令', direct_search: '开始按关键词搜索', finish_platform: '已保留报价并结束', compare_next: '开始其他平台比价'}[action]);
    } catch (error) {
      toast(error.message, true);
      await refreshSelected().catch(() => {});
    } finally { state.busyControls.delete(task.id); renderLive(); }
  }

  function unwrapQuote(value) { return value && (value.cart || value.data && value.data.cart || value); }
  function quoteCard(title, platform, raw) {
    const quote = unwrapQuote(raw);
    if (!quote) return `<section class="quote-card"><div class="quote-side-label">${escape(title)} · ${escape(platforms[platform] || platform || '待判断')}</div><div class="quote-amount empty-amount">—</div><p class="small muted">尚未完成本平台购物车核价</p></section>`;
    const amount = quote.total_minor == null ? quote.amount_minor : quote.total_minor;
    return `<section class="quote-card"><div class="quote-side-label">${escape(title)} · ${escape(platforms[quote.platform || platform] || quote.platform || platform || '待判断')}</div><h3 class="quote-name">${escape(quote.product_title || quote.title || '商品名称未记录')}</h3><div class="quote-amount${typeof amount !== 'number' ? ' empty-amount' : ''}">${escape(money(amount))}</div>${quote.total_text ? `<p class="quote-raw">原文：${escape(quote.total_text)}</p>` : ''}<div class="quote-facts"><div><span>规格</span><strong>${escape(attributeText(quote.configuration || quote.attributes) || '未记录')}</strong></div><div><span>数量</span><strong>${escape(quote.quantity == null ? '未核实' : quote.quantity)}</strong></div><div><span>价格口径</span><strong>${escape(quote.price_basis === 'cart_selected_total' ? '仅勾选目标商品的购物车合计' : quote.price_label || quote.price_basis || '未记录')}</strong></div><div><span>店铺</span><strong>${escape(quote.shop || '未记录')}</strong></div></div>${list(quote.condition_flags || quote.conditions).length ? `<div class="condition-block">${escape(attributeText(quote.condition_flags || quote.conditions))}</div>` : ''}<details><summary class="small muted">查看报价事实</summary>${codeBlock(raw)}</details></section>`;
  }

  const offerKindNames = {SHOP_COUPON: '店铺券', PLATFORM_COUPON: '平台券', STORE_THRESHOLD: '店铺满减', CROSS_STORE_THRESHOLD: '跨店满减',
    DIRECT_DISCOUNT: '直降/立减', PERCENT_DISCOUNT: '折扣', SUBSIDY: '国补/政府补贴', RED_PACKET: '红包/礼金', COINS: '金币/京豆',
    MEMBER: '会员', PAYMENT: '支付优惠', TRADE_IN: '以旧换新', GIFT: '赠品/换购', SHIPPING: '运费', OTHER: '其他优惠'};
  const offerStateNames = {AUTO_APPLIED: '已自动享受', CLAIMED: '已领取', CLAIMABLE: '待领取', MEMBER_ONLY: '会员专享',
    REGION_LIMITED: '限地区', EXPIRED: '已过期', SOLD_OUT: '已抢完'};
  const offerAppliedBadges = {APPLIED: ['已计入', 'teal'], CONDITIONAL: ['条件优惠', 'orange'], UNKNOWN: ['未确认', 'indigo']};

  // Offer terms as recorded and checked by the algorithm (result.offer_review). Read-only:
  // the cart total above stays the delivered price; nothing here is subtracted from it.
  function offerTerms(offer) {
    const parts = [];
    if (typeof offer.threshold_minor === 'number') parts.push(offer.threshold_minor === 0 ? '无门槛' : `满 ${money(offer.threshold_minor)}`);
    if (typeof offer.amount_minor === 'number') parts.push(`减 ${money(offer.amount_minor)}`);
    if (typeof offer.percent_off === 'number') parts.push(`减 ${offer.percent_off}%`);
    return parts.join(' · ');
  }

  function offerRow(offer) {
    const applied = offerAppliedBadges[offer.applied] || offerAppliedBadges.UNKNOWN;
    const state = offerStateNames[offer.state];
    const terms = offerTerms(offer);
    return `<li class="offer-row${offer.available === false ? ' offer-unavailable' : ''}"><div class="offer-head"><strong>${escape(offerKindNames[offer.kind] || offer.label || '优惠')}</strong>${badge(applied[0], applied[1])}${state ? badge(state, offer.available === false ? 'red' : undefined) : ''}${offer.stacking === 'EXCLUSIVE' ? badge('不可叠加', 'red') : ''}</div>${terms ? `<div class="offer-terms">${escape(terms)}</div>` : ''}${offer.source_text ? `<div class="offer-source">原文：${escape(offer.source_text)}</div>` : ''}</li>`;
  }

  function offerReviewBlock(title, platform, review) {
    if (!review || typeof review !== 'object') return '';
    const offers = list(review.offers), issues = list(review.issues), notes = list(review.cart_notes);
    if (!offers.length && !issues.length && !notes.length) return '';
    const counts = review.counts || {};
    const summary = `已计入 ${counts.APPLIED || 0} · 条件 ${counts.CONDITIONAL || 0} · 未确认 ${counts.UNKNOWN || 0}`;
    return `<section class="offer-review"><div class="offer-review-head"><strong>${escape(title)} · ${escape(platforms[platform] || platform || '待判断')}</strong><span class="small muted">${escape(summary)}</span></div>${offers.length ? `<ul class="offer-list">${offers.map(offerRow).join('')}</ul>` : '<p class="small muted">详情页未记录优惠</p>'}${notes.length ? `<div class="offer-notes"><span>购物车提示（仅记录，不凑单）</span>${notes.map(note => `<p>${escape(note.text)}</p>`).join('')}</div>` : ''}${issues.length ? `<ul class="offer-issues">${issues.map(issue => `<li>${escape(issue.message || issue.code)}</li>`).join('')}</ul>` : ''}</section>`;
  }

  function matchLabel(value) {
    if (value === true || value === 'SAME') return '一致';
    if (value === false || value === 'DIFFERENT') return '不一致';
    return '待证实';
  }

  function renderComparison() {
    const task = state.task;
    if (!task) return;
    const context = task.context || {}, result = task.result;
    if (context.guided) {
      const guide = context.guided;
      $('result-state').textContent = result ? (hasCartQuote(task) ? '购物车核价已完成' : '任务已结束，购物车核价未完成') : '按现场可见信息更新';
      const reports = Object.values(context.platform_reports || {}).filter(report => result || report.platform !== guide.platform);
      const opened = new Set(Array.from($('comparison-content').querySelectorAll('details[data-offer-frame][open]'), item => item.dataset.offerFrame));
      const purchase = item => typeof PurchaseSummary !== 'undefined' ? PurchaseSummary.render(item.purchase) : '';
      const offers = item => list(item.purchase?.offer_ledger || item.offers).filter(o => o.verification === 'image_verified').map(o => {
        const state = o.benefit_type && o.benefit_type !== 'cash_discount' ? '附加权益，不抵扣现金' : {applied: o.applied_in === 'cart' ? '购物车页面标明已抵扣' : '已计入当前展示价，不重复扣减', conditional:'满足条件后可用', observed:'已观测，适用情况待核'}[o.application] || '适用情况待核';
        const details = [Number.isInteger(o.amount_minor) ? '减免 ¥'+(o.amount_minor/100).toFixed(2) : '',
          o.threshold_minor === 0 ? '无门槛' : Number.isInteger(o.threshold_minor) ? '满 ¥'+(o.threshold_minor/100).toFixed(2)+' 可用' : '',
          o.condition || ''].filter(Boolean);
        return '<li>'+escape(o.text)+' · '+escape(state)+(details.length ? '<br><span>'+escape(details.join(' · '))+'</span>' : '')+'</li>';
      }).join('');
      const evidence = item => {
        const frames = list(item.offer_evidence).map((frame, i) => {
          const url = artifact(frame.url);
          if (!url || !frame.ref) return '';
          const previous = frame.scope?.startsWith('cart:') && frame.scope !== item.cart_offer_scope;
          const label = escape(frame.route || '优惠明细')+' · 截图 '+(i+1)+(previous ? '（上次核价）' : '');
          return '<details data-offer-frame="'+escape(frame.ref)+'"'+(opened.has(frame.ref)?' open':'')+'><summary>'+label+'</summary><img loading="lazy" style="max-width:100%;height:auto" src="'+escape(url)+'" alt="'+label+'"></details>';
        }).join('');
        return (item.offer_status === 'pending' ? '<p>优惠截图已保存，后台正在识别；结果会自动补充。</p>' : '')+
          (list(item.offers).some(o => o.verification !== 'image_verified') ? '<p>旧版优惠读取尚未通过截图核对，暂不作为已确认优惠展示。</p>' : '')+
          (item.display_price ? '<p>详情页展示价：¥'+escape((item.display_price.amount_minor/100).toFixed(2))+'；购物车价格以实际核价为准。</p>' : '')+
          (list(item.offer_issues).length ? '<p>部分优惠证据尚不完整，已保留原图和缺项；未额外扣减购物车金额。</p>' : '')+
          (list(item.offer_unknowns).length ? '<p>待补读：'+escape(item.offer_unknowns.join('；'))+'</p>' : '')+
          (item.offer_coverage_note ? '<p>'+escape(item.offer_coverage_note)+'</p>' : '')+
          (item.cart_offer_note ? '<p>'+escape(item.cart_offer_note)+'</p>' : '')+frames;
      };
      const cartEvidence = item => {
        const add = item.add_evidence || {};
        const selection = item.selection_observation || {};
        if (!item.add_evidence && !item.cart_frame_ref && !selection.frame_ref) return '';
        const facts = [];
        if (add.selection_frame_ref) facts.push(add.spec && Number.isInteger(add.quantity) ? '所选规格 ' + add.spec + ' × ' + add.quantity : '已保存你选好的规格图，在购物车对照');
        if (add.receipt) facts.push('平台凭据 · ' + add.receipt);
        else if (add.dispatch === 'not_sent') facts.push('手机没有收到加购点击');
        else if (add.selection_frame_ref && !Number.isInteger(add.cart_quantity)) facts.push(add.dispatch === 'sent' ? '加购点击已接受，继续自动进入购物车核价' : '加购回执未返回，自动检查购物车，不重复添加');
        else if (add.user_reported) facts.push('已记录你自行加购');
        if (Number.isInteger(add.cart_quantity)) facts.push('购物车可见名称对应，共 ' + add.cart_quantity + ' 件；规格以加购前记录为准');
        const frames = [[add.selection_frame_ref || selection.frame_ref, '所选规格截图'], [add.receipt_frame_ref || add.frame_ref, '加购交接截图'],
                        [item.cart_frame_ref, '购物车核价截图'], ...list(item.cart_diagnostics).map(d => [d.frame_ref, '购物车识别失败时的画面'])];
        const pictures = frames.filter(([ref]) => task.id && /^[0-9a-f]{32}$/.test(ref || '')).map(([ref, caption]) => {
          const url = artifact('/artifacts/' + encodeURIComponent(task.id) + '/screen-' + ref + '.png');
          return '<details data-offer-frame="'+escape(ref)+'"'+(opened.has(ref)?' open':'')+'><summary>'+caption+
            '</summary><img loading="lazy" style="max-width:100%;height:auto" src="'+escape(url)+'" alt="'+caption+'"></details>';
        }).join('');
        return '<h3>加购与核价证据</h3>'+facts.map(f => '<p>'+escape(f)+'</p>').join('')+pictures;
      };
      $('comparison-content').innerHTML = reports.map(report => '<section class="result-summary"><h3>'+escape(platforms[report.platform] || report.platform)+'</h3><p>'+escape(report.strategy?.summary || '')+'</p>'+
        purchase(report)+'<details class="purchase-details"><summary>优惠解释与核验依据</summary><ul>'+offers(report)+'</ul>'+evidence(report)+cartEvidence(report)+'</details>'+(report.image_note ? '<p>'+escape(report.image_note)+'</p>' : '')+'</section>').join('')+
        (!result ? purchase(guide) : '')+
        (!result && (list(guide.offers).length || list(guide.offer_evidence).length || guide.offer_coverage_note) ? '<h3>已见优惠</h3><ul>'+offers(guide)+'</ul>'+evidence(guide) : '')+
        (!result ? cartEvidence(guide) : '')+
        (guide.image_note && !result ? '<p>'+escape(guide.image_note)+'</p>' : '');
      return;
    }
    const source = result && result.source || context.source_quote, target = result && result.target || context.target_quote;
    $('result-state').textContent = result ? '结果已记录' : task.manual_request?.type === 'platform_quote_decision' ? '本平台核价完成，等待你的决定' : source || target ? '已核实部分平台报价' : '等待购物车核价';
    let html = `<div class="quote-grid">${quoteCard('来源报价', context.source_platform || task.input && task.input.source_platform, source)}${result?.result_kind === 'SINGLE_PLATFORM_QUOTE' ? '' : quoteCard('目标报价', context.target_platform, target)}</div>`;
    const reports = result?.platform_reports || context.platform_reports || {};
    for (const report of Object.values(reports)) {
      if (report?.strategy) html += `<section class="result-summary"><h3>${escape(platforms[report.platform] || report.platform)} · 核价策略</h3><p>${escape(report.strategy.summary)}</p><ol>${list(report.strategy.steps).map(step => `<li>${escape(step)}</li>`).join('')}</ol></section>`;
    }
    if (!result) {
      for (const side of ['source', 'target']) {
        const record = context[side + '_detail_offers'], terms = record?.data;
        if (!terms) continue;
        const draftOffers = list(terms.offers).map(o => ({...o, applied: o.applied === 'APPLIED' ? 'UNKNOWN' : o.applied}));
        const counts = draftOffers.reduce((counts, offer) => { const key = offer.applied || 'UNKNOWN'; counts[key] = (counts[key] || 0) + 1; return counts; }, {});
        const review = reports[side]?.offer_review || {offers: draftOffers,
          issues: list(terms.unknowns).map(message => ({message})), cart_notes: [], counts};
        html += `<p class="small muted">${escape(terms.summary || '已读取当前可见优惠条款；领取和是否计入合计单独核实。')}</p>` + offerReviewBlock(side === 'source' ? '来源优惠条款' : '目标优惠条款', context[side + '_platform'], review);
      }
    }
    if (result) {
      const review = result.offer_review && typeof result.offer_review === 'object' ? result.offer_review : null;
      const offerHtml = review ? `${offerReviewBlock('来源优惠', source && source.platform || context.source_platform, review.source)}${offerReviewBlock('目标优惠', target && target.platform || context.target_platform, review.target)}` : '';
      const conditionHtml = review ? (offerHtml ? `<div class="offer-review-grid">${offerHtml}</div>` : '')
        : list(result.conditions).length ? `<div class="condition-block"><strong>适用条件</strong><p>${escape(attributeText(result.conditions))}</p></div>` : '';
      html += `<div class="result-summary"><h3>${escape(result.summary || '已记录实际购物车报价')}</h3>${conditionHtml}${list(result.missing_fields).length ? `<p class="inline-error">缺项：${escape(attributeText(result.missing_fields))}</p>` : ''}<details><summary class="small muted">完整结果记录</summary>${codeBlock(result)}</details></div>`;
    }
    $('comparison-content').innerHTML = html;
  }

  function selectedEvents() {
    const merged = new Map(state.taskEvents.filter(event => event.task_id === state.taskId).map(event => [event.id, event]));
    for (const event of state.events.values()) if (event.task_id === state.taskId) merged.set(event.id, event);
    return Array.from(merged.values()).sort((a, b) => Number(a.id) - Number(b.id));
  }

  function renderRoles() {
    const events = state.task ? selectedEvents() : [];
    let runs = 0;
    $('role-grid').innerHTML = state.roles.length ? state.roles.map((role, index) => {
      const roleEvents = events.filter(event => event.role === role.id);
      const lifecycle = roleEvents.filter(event => ['ROLE_QUEUED', 'ROLE_START', 'ROLE_END', 'ERROR'].includes(event.kind));
      const last = lifecycle[lifecycle.length - 1], latest = roleEvents[roleEvents.length - 1];
      let status = '未调度';
      if (last) { status = last.kind === 'ROLE_QUEUED' ? 'QUEUED' : last.kind === 'ROLE_START' ? 'RUNNING' : last.kind === 'ERROR' ? 'FAILED' : last.status || '已结束'; runs += 1; }
      const output = latest && latest.data && latest.data.output;
      if (role.id === 'navigator' && last && last.kind === 'ROLE_END' && ['SUCCESS', 'PARTIAL'].includes(status)) {
        status = (last.data && last.data.output && last.data.output.data || {}).goal_reached ? '页面已识别' : '导航建议已生成';
      }
      if (state.task && list(state.runtime.engine && state.runtime.engine.active_roles).some(call => call.role === role.id && call.task_id === state.task.id)) status = 'RUNNING';
      const summary = role.id === 'navigator' && last && last.kind === 'ROLE_END'
        ? last.message || '导航结果等待执行验证' : output && output.summary || latest && latest.message || role.description || '';
      const ended = roleEvents.filter(event => event.kind === 'ROLE_END');
      const total = ended.reduce((sum, event) => sum + (event.duration_ms || 0), 0);
      const failed = ended.filter(event => event.status === 'FAILED').length;
      const handoffs = roleEvents.filter(event => event.kind === 'ROLE_HANDOFF');
      const handoff = handoffs.reduce((sum, event) => sum + (event.data.handoff_prepare_ms || 0) + (event.data.result_validation_ms || 0), 0);
      const blocks = roleEvents.filter(event => event.kind === 'ROLE_REVIEW_DECISION' && event.data.blocking).length;
      return `<button class="role-card${status === 'RUNNING' ? ' running' : ''}" data-role-id="${escape(role.id)}" title="${escape(summary)}"><div class="role-card-top"><span class="role-icon">${String(index + 1).padStart(2, '0')}</span><span class="role-name">${escape(role.name)}</span>${badge(status)}</div><div class="role-detail">${escape(summary.slice(0, 100))}</div><div class="small muted">${ended.length} 次调用 · ${failed} 次失败 · 累计 ${ended.length ? escape(duration(total)) : '未测量'}</div><div class="small muted">交接处理 ${handoffs.length ? escape(duration(handoff)) : '未测量'}${role.id === 'evidence_reviewer' ? ` · ${blocks} 次阻止通过` : ''}</div></button>`;
    }).join('') : blank('尚未读取角色定义');
    $('role-run-count').textContent = `${runs} / ${state.roles.length || '—'} 个角色有调度记录`;
  }

  function mergeEvents(events, advanceCursor = true) {
    for (const event of list(events)) {
      if (!Number.isSafeInteger(event.id) || event.id < 1) continue;
      state.events.set(event.id, event);
      if (advanceCursor) state.eventCursor = Math.max(state.eventCursor, event.id);
    }
    if (state.events.size > 6000) {
      const ids = Array.from(state.events.keys()).sort((a, b) => a - b);
      ids.slice(0, ids.length - 6000).forEach(id => state.events.delete(id));
    }
  }

  async function loadEvents() {
    for (let page = 0; page < 10; page += 1) {
      const events = list(await api(`/api/events?after=${state.eventCursor}`));
      if (!events.length) break;
      const before = state.eventCursor;
      mergeEvents(events);
      if (events.length < 1000 || before === state.eventCursor) break;
    }
    renderEvents();
    renderLive();
  }

  async function loadTaskEvents(id) {
    let cursor = 0, collected = [];
    for (let page = 0; page < 10; page += 1) {
      const events = list(await api(`/api/tasks/${pathId(id)}/events?after=${cursor}`));
      if (!events.length) break;
      collected = collected.concat(events).slice(-3000);
      const next = Math.max(...events.map(event => Number(event.id) || 0));
      if (events.length < 1000 || next <= cursor) break;
      cursor = next;
    }
    if (id === state.taskId) { state.taskEvents = collected; renderLive(); }
    if (id === $('event-task').value) state.filterTaskEvents = collected;
    renderEvents();
  }

  function filteredEvents() {
    const map = new Map(state.events);
    for (const event of state.taskEvents) map.set(event.id, event);
    const taskId = $('event-task').value, kind = $('event-kind').value, role = $('event-role').value;
    for (const event of state.filterTaskEvents) if (event.task_id === taskId) map.set(event.id, event);
    const query = $('event-search').value.trim().toLocaleLowerCase();
    return Array.from(map.values()).filter(event => (!taskId || event.task_id === taskId) && (!kind || String(event.kind).startsWith(kind)) && (!role || event.role === role) && (!query || json(event).toLocaleLowerCase().includes(query))).sort((a, b) => Number(b.id) - Number(a.id));
  }

  function renderEvents() {
    const events = filteredEvents();
    $('event-count').textContent = `${events.length} 条事件${state.events.size >= 6000 ? ' · 窗口保留最近 6000 条，完整历史可导出任务' : ''}`;
    if (!events.some(event => event.id === state.eventId)) state.eventId = events.length ? events[0].id : null;
    $('event-list').innerHTML = events.length ? events.slice(0, 1000).map(event => `<button class="event-row${event.id === state.eventId ? ' selected' : ''}" data-event-id="${escape(event.id)}"><div class="event-row-head"><span class="event-kind">${escape(event.kind)}</span><time>${escape(date(event.timestamp))}</time></div><p class="event-message">${escape(event.message || '无事件描述')}</p><div class="event-row-foot"><span class="event-role-label">${escape(roleName(event.role))}${event.task_id ? ` · ${escape(event.task_id.slice(0, 8))}` : ''}</span><span>${event.duration_ms == null ? `#${escape(event.id)}` : escape(duration(event.duration_ms))}</span></div></button>`).join('') : blank('没有匹配的真实事件。可调整筛选，或等待任务产生记录。');
    renderEventDetail(events.find(event => event.id === state.eventId));
  }

  function eventArtifacts(value, depth = 0, result = new Set()) {
    if (depth > 5 || result.size > 30 || value == null) return result;
    if (typeof value === 'string') { const url = artifact(value); if (url) result.add(url); }
    else if (Array.isArray(value)) value.slice(0, 100).forEach(item => eventArtifacts(item, depth + 1, result));
    else if (typeof value === 'object') Object.values(value).slice(0, 100).forEach(item => eventArtifacts(item, depth + 1, result));
    return result;
  }

  function renderEventDetail(event) {
    if (!event) { $('event-detail').innerHTML = blank('选择事件以查看输入引用、真实输出与测量耗时。'); return; }
    const data = event.data && typeof event.data === 'object' ? event.data : {};
    const timing = {...(data.metrics || {}), ...data};
    const fields = [['queue_ms', '排队'], ['first_event_ms', '首事件'], ['model_ms', '模型'], ['parse_ms', '解析'], ['validation_ms', '校验'], ['adb_ms', 'ADB'], ['observation_age_ms', '观察距执行'], ['post_click_wait_ms', '点击后等待'], ['budget_ms', '性能目标'], ['exceeded_by_ms', '超出目标'], ['duration_ms', '事件总耗时']];
    const effect = data.result && typeof data.result === 'object' ? data.result : data;
    const hasEffect = ['sent', 'system_accepted', 'effect_verified'].some(key => typeof effect[key] === 'boolean');
    const refs = Array.from(eventArtifacts(data));
    const screenshot = artifact(data.screenshot_url || data.observation && data.observation.screenshot_url);
    $('event-detail').innerHTML = `<div class="detail-eyebrow">EVENT #${escape(event.id)}</div><h2>${escape(event.kind)}</h2><div class="detail-meta"><span>${escape(roleName(event.role))}</span><time>${escape(date(event.timestamp, true))}</time>${event.status ? badge(event.status) : ''}</div><p class="detail-message">${escape(event.message || '')}</p><div class="timing-grid">${fields.map(([key, title]) => {
      const value = key === 'duration_ms' ? event.duration_ms : timing[key];
      return `<div class="timing-cell${value == null ? ' unknown' : ''}"><span>${title}</span><strong>${escape(duration(value))}</strong></div>`;
    }).join('')}</div><p class="timing-explainer">仅显示服务实际记录的区间；未测量值不按其他耗时估算。</p>${hasEffect ? `<div class="effect-track"><span>${effect.sent === true ? '已发送' : effect.sent === false ? '未发送' : '发送状态未知'}</span><span>${effect.system_accepted === true ? '系统已接收' : '系统接收未确认'}</span><span>${effect.effect_verified === true ? '效果已验证' : '效果未证实'}</span></div>` : ''}<h3 class="detail-section-label">关联与请求</h3><dl class="provenance-grid"><div><dt>任务 ID</dt><dd>${escape(event.task_id || '引擎事件')}</dd></div><div><dt>步骤 ID</dt><dd>${escape(event.step_id || '未记录')}</dd></div><div><dt>请求 ID</dt><dd>${escape(data.request_id || '未记录')}</dd></div><div><dt>进程 ID</dt><dd>${escape(data.process_id == null ? '未记录' : data.process_id)}</dd></div></dl>${data.input_refs ? `<h3 class="detail-section-label">输入引用</h3>${codeBlock(data.input_refs)}` : ''}${data.output !== undefined ? `<h3 class="detail-section-label">角色输出</h3>${codeBlock(data.output)}` : ''}${screenshot && /\.(png|jpe?g|webp)(?:\?|$)/i.test(screenshot) ? `<a href="${escape(screenshot)}" target="_blank" rel="noopener"><img class="event-artifact" src="${escape(screenshot)}" alt="本事件引用的原始设备截图" loading="lazy"></a>` : ''}${refs.length ? `<h3 class="detail-section-label">证据文件</h3><ul>${refs.map(url => `<li><a href="${escape(url)}" target="_blank" rel="noopener">${escape(url.split('/').pop())}</a></li>`).join('')}</ul>` : ''}<details open><summary class="detail-section-label">完整事件数据</summary>${codeBlock(event.data)}</details>`;
  }

  function openEvent(id) {
    const event = state.events.get(Number(id)) || state.taskEvents.find(item => item.id === Number(id));
    if (!event) return;
    $('event-task').value = event.task_id || '';
    $('event-kind').value = '';
    $('event-role').value = '';
    $('event-search').value = '';
    state.eventId = event.id;
    showView('events');
  }

  function renderStream(status) {
    $('stream-indicator').innerHTML = `<span class="status-dot${status === 'connected' ? '' : ' pending'}"></span>${status === 'connected' ? '实时事件已连接' : status === 'unsupported' ? '浏览器不支持 SSE · 定时同步' : '事件流重连中'}`;
  }

  function scheduleRefresh(events) {
    if (events.some(event => String(event.kind).startsWith('EXPERIENCE'))) state.pendingLibraryRefresh = true;
    if (!events.some(event => event.kind !== 'ROLE_EVENT')) return;
    if (state.refreshTimer) return;
    state.refreshTimer = setTimeout(async () => {
      state.refreshTimer = null;
      const operations = [loadTasks(), loadStatus()];
      if (state.pendingLibraryRefresh) { state.pendingLibraryRefresh = false; operations.push(loadLibrary()); }
      await Promise.allSettled(operations);
    }, 450);
  }

  function connectStream() {
    if (!('EventSource' in window)) { renderStream('unsupported'); return; }
    if (state.stream) state.stream.close();
    if (state.streamRetry) { clearTimeout(state.streamRetry); state.streamRetry = null; }
    const stream = new EventSource(`/api/stream?after=${state.eventCursor}`);
    state.stream = stream;
    stream.onopen = () => {
      if (state.stream !== stream) return;
      state.streamConnected = true;
      state.streamFailures = 0;
      renderStream('connected');
      if (!state.online) loadHealth().catch(() => {});
    };
    stream.addEventListener('update', event => {
      if (state.stream !== stream) return;
      try {
        const events = list(JSON.parse(event.data).events);
        mergeEvents(events);
        renderEvents();
        renderLive();
        scheduleRefresh(events);
      } catch (error) { toast(`事件流数据无法解析：${error.message}`, true); }
    });
    stream.onerror = () => {
      if (state.stream !== stream) return;
      stream.close();
      state.stream = null;
      state.streamConnected = false;
      renderStream('reconnecting');
      loadHealth().catch(() => {});
      const delay = Math.min(15000, 1000 * (2 ** Math.min(state.streamFailures++, 4)));
      state.streamRetry = setTimeout(connectStream, delay);
    };
  }

  async function loadLibrary() {
    state.experiences = list(await api('/api/experiences'));
    if (state.experienceId) {
      const entry = state.experiences.find(item => item.id === state.experienceId);
      if (entry && (!state.experience || entry.revision >= state.experience.revision)) {
        const changed = !state.experience || entry.revision !== state.experience.revision;
        state.experience = entry;
        if (changed) {
          const id = entry.id;
          api(`/api/experiences/${pathId(id)}/versions`).then(versions => {
            if (state.experienceId === id) { state.versions = list(versions); state.versionError = ''; renderExperienceDetail(); }
          }).catch(error => { if (state.experienceId === id) { state.versionError = error.message; renderExperienceDetail(); } });
        }
      }
    }
    renderLibrary();
  }

  function renderLibrary() {
    const type = $('library-type').value, role = $('library-role').value, status = $('library-status').value;
    const query = $('library-search').value.trim().toLocaleLowerCase();
    const entries = state.experiences.filter(entry => (!type || entry.type === type) && (!role || entry.role === role || entry.role === 'all') && (!status || entry.status === status) && (!query || json(entry).toLocaleLowerCase().includes(query)));
    $('library-count').textContent = String(state.experiences.length);
    $('experience-count').textContent = `${entries.length} 条经验`;
    $('experience-list').innerHTML = entries.length ? entries.map(entry => `<button class="experience-row${entry.id === state.experienceId ? ' selected' : ''}" data-experience-id="${escape(entry.id)}"><div class="experience-row-head"><span class="badge">${escape(experienceTypes[entry.type] || entry.type)}</span><span class="mono">r${escape(entry.revision)}</span></div><h3>${escape(entry.title)}</h3><p class="experience-row-preview">${escape(String(entry.content || '').slice(0, 180))}</p><div class="experience-row-foot"><span>${escape(entry.role === 'all' ? '全部角色' : roleName(entry.role))}</span>${badge(experienceStatuses[entry.status] || entry.status, entry.status === 'active' ? 'teal' : entry.status === 'disabled' ? '' : 'orange')}</div></button>`).join('') : blank(state.experiences.length ? '没有符合筛选的经验。' : '经验库为空。任务诊断产生的建议与手动新增内容会保存在这里。');
    renderExperienceDetail();
  }

  async function selectExperience(id) {
    state.experienceId = id;
    state.experience = state.experiences.find(entry => entry.id === id) || null;
    state.versions = [];
    state.versionError = '';
    state.experienceLoading = true;
    const token = ++state.experienceToken;
    showView('library');
    renderLibrary();
    const responses = await Promise.allSettled([api(`/api/experiences/${pathId(id)}`), api(`/api/experiences/${pathId(id)}/versions`)]);
    if (token !== state.experienceToken || state.experienceId !== id) return;
    state.experienceLoading = false;
    if (responses[0].status === 'fulfilled') state.experience = responses[0].value;
    else toast(responses[0].reason.message, true);
    if (responses[1].status === 'fulfilled') state.versions = list(responses[1].value);
    else state.versionError = responses[1].reason.message;
    renderLibrary();
  }

  function renderExperienceDetail() {
    const entry = state.experience;
    if (!entry) { $('experience-detail').innerHTML = blank(state.experienceLoading ? '正在读取经验…' : '选择经验，查看完整内容、来源与修订记录。'); return; }
    const provenance = entry.provenance || {};
    $('experience-detail').innerHTML = `<div class="experience-detail-head"><div><div class="detail-eyebrow">${escape(experienceTypes[entry.type] || entry.type)} · r${escape(entry.revision)}</div><h2>${escape(entry.title)}</h2></div><button class="button secondary small-button" id="edit-experience">编辑</button></div><div class="experience-tags">${badge(experienceStatuses[entry.status] || entry.status, entry.status === 'active' ? 'teal' : 'orange')}<span class="badge">${escape(entry.role === 'all' ? '全部角色' : roleName(entry.role))}</span><span class="badge">${escape(platforms[entry.platform] || entry.platform)}</span></div><p class="experience-scope">适用范围：${escape(entry.scope)}</p><h3 class="detail-section-label">当前内容</h3>${codeBlock(entry.content)}<h3 class="detail-section-label">来源与验证</h3><dl class="provenance-grid"><div><dt>来源任务</dt><dd>${provenance.task_id ? `<button class="text-button mono" data-task-id="${escape(provenance.task_id)}">${escape(provenance.task_id)}</button>` : '未关联'}</dd></div><div><dt>来源步骤</dt><dd>${escape(provenance.step_id || '未记录')}</dd></div><div><dt>变更原因</dt><dd>${escape(provenance.reason || '未记录')}</dd></div><div><dt>更新时间</dt><dd>${escape(date(entry.updated_at, true))}</dd></div></dl>${list(provenance.evidence_refs).length ? `<h4 class="detail-section-label">证据引用</h4><ul>${provenance.evidence_refs.map(ref => { const url = artifact(ref); return `<li>${url ? `<a href="${escape(url)}" target="_blank" rel="noopener">${escape(ref)}</a>` : escape(asText(ref))}</li>`; }).join('')}</ul>` : ''}<details><summary class="detail-section-label">验证记录</summary>${codeBlock(entry.validation || {})}</details><h3 class="detail-section-label">修订历史</h3>${state.experienceLoading ? blank('正在读取修订…') : state.versionError ? `<p class="inline-error">${escape(state.versionError)}</p>` : state.versions.length ? `<div class="revision-list">${state.versions.map(version => `<div class="revision-row"><span class="revision-number">r${escape(version.revision)}</span><div><strong>${escape(version.reason || '未填写变更原因')}</strong><p>${escape(date(version.created_at))}${version.id === entry.current_version_id ? ' · 当前修订' : ''}</p></div><button class="text-button" data-revision-id="${escape(version.id || version.version_id)}">查看</button></div>`).join('')}</div>` : blank('服务未返回修订记录。')}`;
  }

  function showDialog(id) {
    const dialog = $(id);
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }

  function closeDialog(id) {
    const dialog = $(id);
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
  }

  function setSelect(id, value) {
    const select = $(id), selected = String(value || '');
    if (!Array.from(select.options).some(option => option.value === selected)) select.add(new Option(selected, selected));
    select.value = selected;
  }

  function openExperienceEditor(entry = null) {
    state.editing = entry ? JSON.parse(json(entry)) : null;
    $('experience-form').reset();
    $('editor-title').textContent = entry ? `编辑经验 · 当前 r${entry.revision}` : '新建经验';
    $('experience-title').value = entry && entry.title || '';
    setSelect('experience-type', entry && entry.type || 'prompt');
    setSelect('experience-role', entry && entry.role || 'all');
    setSelect('experience-platform', entry && entry.platform || 'ANY');
    setSelect('experience-status', entry && entry.status || 'draft');
    $('experience-scope').value = entry && entry.scope || 'task';
    $('experience-before').value = entry && entry.content || '';
    $('experience-content').value = entry && entry.content || '';
    $('editor-before-wrap').classList.toggle('hidden', !entry);
    $('editor-diff').classList.toggle('single', !entry);
    $('experience-content-label').textContent = entry ? '修改后' : '内容';
    const provenance = entry && entry.provenance || {};
    $('experience-task').value = provenance.task_id || '';
    $('experience-step').value = provenance.step_id || '';
    $('experience-reason').value = '';
    $('experience-evidence').value = list(provenance.evidence_refs).map(asText).join('\n');
    $('experience-validation').value = json(entry && entry.validation || {});
    setFeedback('experience-feedback', '每次保存都会保留独立修订。当前编辑不会修改基础角色提示词文件。');
    showDialog('experience-editor');
  }

  async function saveExperience(event) {
    event.preventDefault();
    if (!$('experience-form').reportValidity()) return;
    let validation;
    try {
      validation = JSON.parse($('experience-validation').value || '{}');
      if (!validation || Array.isArray(validation) || typeof validation !== 'object') throw new Error('验证记录必须是 JSON 对象');
    } catch (error) { setFeedback('experience-feedback', `验证记录格式错误：${error.message}`, true); return; }
    const editing = state.editing;
    const payload = {title: $('experience-title').value.trim(), type: $('experience-type').value, role: $('experience-role').value,
      platform: $('experience-platform').value, status: $('experience-status').value, scope: $('experience-scope').value.trim() || 'task',
      content: $('experience-content').value, validation,
      provenance: {...(editing && editing.provenance || {}), task_id: $('experience-task').value.trim() || null,
        step_id: $('experience-step').value.trim() || null, reason: $('experience-reason').value.trim(),
        evidence_refs: $('experience-evidence').value.split('\n').map(line => line.trim()).filter(Boolean)}};
    if (!payload.title || !payload.content.trim()) { setFeedback('experience-feedback', '标题与内容不能为空。', true); return; }
    $('save-experience').disabled = true;
    try {
      const saved = await api(editing ? `/api/experiences/${pathId(editing.id)}` : '/api/experiences', {method: editing ? 'PATCH' : 'POST', body: payload});
      closeDialog('experience-editor');
      toast(`已保存修订 r${saved.revision}`);
      await loadLibrary();
      await selectExperience(saved.id);
    } catch (error) { setFeedback('experience-feedback', error.message, true); }
    finally { $('save-experience').disabled = false; }
  }

  function openRevision(id) {
    const entry = state.experience, revision = state.versions.find(item => (item.id || item.version_id) === id);
    if (!entry || !revision || !revision.snapshot) { toast('此修订没有可读取的快照。', true); return; }
    state.revision = {entryId: entry.id, versionId: id, snapshot: revision.snapshot};
    $('revision-title').textContent = `修订 r${revision.revision} · ${revision.snapshot.title || entry.title}`;
    $('revision-content').innerHTML = `<div class="revision-meta"><span>${escape(date(revision.created_at, true))}</span><span>${escape(revision.reason || '未填写变更原因')}</span></div><div class="revision-diff"><div><h3 class="detail-section-label">所选修订 r${escape(revision.revision)}</h3>${codeBlock(revision.snapshot.content || '')}</div><div><h3 class="detail-section-label">当前内容 r${escape(entry.revision)}</h3>${codeBlock(entry.content || '')}</div></div><details><summary class="detail-section-label">所选修订的完整内容与来源</summary>${codeBlock(revision.snapshot)}</details>`;
    $('restore-experience').disabled = entry.current_version_id === id;
    $('restore-experience').textContent = entry.current_version_id === id ? '当前修订' : '恢复此修订';
    showDialog('revision-dialog');
  }

  async function restoreExperience() {
    const revision = state.revision;
    if (!revision) return;
    $('restore-experience').disabled = true;
    try {
      const saved = await api(`/api/experiences/${pathId(revision.entryId)}/restore`, {method: 'POST', body: {version_id: revision.versionId}});
      closeDialog('revision-dialog');
      toast(`已恢复并创建新修订 r${saved.revision}`);
      await loadLibrary();
      await selectExperience(saved.id);
    } finally { $('restore-experience').disabled = false; }
  }

  function bind() {
    $('task-form').addEventListener('submit', submitTask);
    $('experience-form').addEventListener('submit', saveExperience);
    $('task-images').addEventListener('change', event => addFiles(event.target.files));
    const drop = $('image-drop');
    for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('drag-over'); });
    for (const type of ['dragleave', 'drop']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('drag-over'); });
    drop.addEventListener('drop', event => addFiles(event.dataTransfer.files));
    for (const id of ['event-kind', 'event-role']) $(id).addEventListener('change', renderEvents);
    $('event-search').addEventListener('input', renderEvents);
    $('event-task').addEventListener('change', () => {
      state.filterTaskEvents = [];
      renderEvents();
      if ($('event-task').value) run(() => loadTaskEvents($('event-task').value));
    });
    for (const id of ['library-type', 'library-role', 'library-status']) $(id).addEventListener('change', renderLibrary);
    $('library-search').addEventListener('input', renderLibrary);
    $('refresh-tasks').addEventListener('click', () => run(loadTasks));
    $('toggle-archived').addEventListener('click', () => { state.archivedView = !state.archivedView; renderTasks(); });
    $('archive-ended').addEventListener('click', () => run(archiveEnded));
    $('archive-task').addEventListener('click', () => run(() => archiveTask(state.taskId)));
    $('refresh-live').addEventListener('click', () => run(async () => { await refreshSelected(); if (state.taskId) await loadTaskEvents(state.taskId); await loadStatus(); }));
    $('refresh-events').addEventListener('click', () => run(async () => { await loadEvents(); if ($('event-task').value) await loadTaskEvents($('event-task').value); }));
    $('refresh-library').addEventListener('click', () => run(async () => { await loadLibrary(); if (state.experienceId) await selectExperience(state.experienceId); }));
    $('observe-device').addEventListener('click', () => run(observeDevice));
    $('pause-task').addEventListener('click', () => run(() => controlTask('pause')));
    $('resume-task').addEventListener('click', () => run(() => controlTask('resume')));
    $('reselect-task').addEventListener('click', () => run(() => controlTask('reselect')));
    $('cancel-task').addEventListener('click', () => run(() => controlTask('cancel')));
    $('new-experience').addEventListener('click', () => openExperienceEditor());
    $('restore-experience').addEventListener('click', () => run(restoreExperience));
    $('device-chip').addEventListener('click', () => { showDialog('device-dialog'); run(loadStatus); });
    $('refresh-device').addEventListener('click', () => run(async () => { await loadHealth(); await loadStatus(); }));
    document.addEventListener('input', event => {
      if (event.target.id === 'handoff-note') state.handoffNotes.set(handoffKey(), event.target.value);
      if (event.target.id === 'direct-search-query') state.handoffQueries.set(handoffKey(), event.target.value);
    });
    document.addEventListener('change', event => {
      if (event.target.id !== 'handoff-images') return;
      try {
        const key = handoffKey();
        state.handoffUploads.set(key, HandoffSupplement.validate(event.target.files, state.handoffUploads.get(key)));
        state.handoffSignature = '';
        renderHandoff();
      } catch (error) { toast(error.message, true); }
    });
    document.addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-supplement]');
      if (remove && !remove.disabled) {
        const key = handoffKey();
        state.handoffUploads.set(key, (state.handoffUploads.get(key) || []).filter((_, index) => index !== Number(remove.dataset.removeSupplement)));
        state.handoffSignature = '';
        renderHandoff();
        return;
      }
      const guidedAction = event.target.closest('[data-guided]');
      if (guidedAction && !guidedAction.disabled) {
        const id = state.taskId, choice = guidedAction.dataset.guided;
        if (!id || state.busyControls.has(id)) return;
        const body = {action:'guided_step', choice, handoff_id:guidedAction.dataset.invitation};
        if (choice === 'revise_demand') {
          body.note = ($('guided-correction')?.value || '').trim();
          if (!body.note) { toast('请填写需要调整的商品、规格或平台。', true); $('guided-correction')?.focus(); return; }
        }
        state.busyControls.add(id);
        guidedAction.disabled = true;
        run(async () => {
          try { await api('/api/tasks/'+pathId(id)+'/control', {method:'POST',body}); }
          finally {
            state.busyControls.delete(id);
            guidedAction.disabled = false;
            if (id === state.taskId) await refreshSelected();
          }
        });
        return;
      }
      const node = event.target.closest('[data-view], [data-task-id], [data-task-archive], [data-close-dialog], [data-remove-image], [data-event-id], [data-open-event], [data-role-id], [data-experience-id], [data-revision-id], [data-choose-candidate], [data-choose-product-goal], #direct-search-task, #continue-task, #edit-experience');
      if (!node || node.disabled) return;
      if (node.id === 'direct-search-task') { run(() => controlTask('direct_search')); return; }
      if (node.dataset.chooseProductGoal) { run(() => controlTask('choose', node.dataset.chooseProductGoal)); return; }
      if (node.dataset.view) { event.preventDefault(); showView(node.dataset.view); }
      else if (node.dataset.taskArchive) run(() => archiveTask(node.dataset.taskArchive));
      else if (node.dataset.taskId) { event.preventDefault(); run(() => selectTask(node.dataset.taskId)); }
      else if (node.dataset.closeDialog) closeDialog(node.dataset.closeDialog);
      else if (node.dataset.removeImage) {
        const item = state.uploads.find(upload => upload.id === node.dataset.removeImage);
        if (item) URL.revokeObjectURL(item.url);
        state.uploads = state.uploads.filter(upload => upload.id !== node.dataset.removeImage);
        renderUploads();
      } else if (node.dataset.eventId) { state.eventId = Number(node.dataset.eventId); renderEvents(); }
      else if (node.dataset.openEvent) openEvent(node.dataset.openEvent);
      else if (node.dataset.roleId) {
        $('event-role').value = node.dataset.roleId;
        $('event-task').value = state.taskId || '';
        $('event-kind').value = '';
        $('event-search').value = '';
        const events = selectedEvents().filter(item => item.role === node.dataset.roleId);
        const latest = [...events].reverse().find(item => item.data && item.data.output !== undefined) || events[events.length - 1];
        state.eventId = latest && latest.id;
        showView('events');
      } else if (node.dataset.experienceId) run(() => selectExperience(node.dataset.experienceId));
      else if (node.dataset.revisionId) openRevision(node.dataset.revisionId);
      else if (node.dataset.platformDecision) run(() => controlTask(node.dataset.platformDecision));
      else if (node.dataset.chooseCandidate) run(() => controlTask('choose', node.dataset.chooseCandidate));
      else if (node.id === 'continue-task') run(() => controlTask('continue'));
      else if (node.id === 'edit-experience') openExperienceEditor(state.experience);
    });
    document.addEventListener('keydown', event => {
      if (event.key.toLowerCase() === 'n' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target.closest('input,textarea,select,[contenteditable="true"]') && !document.querySelector('dialog[open]')) { event.preventDefault(); showView('new'); $('task-text').focus(); }
    });
    window.addEventListener('hashchange', applyHash);
    window.addEventListener('online', () => { run(loadHealth); connectStream(); });
    window.addEventListener('pagehide', () => { if (state.stream) state.stream.close(); if (state.streamRetry) clearTimeout(state.streamRetry); });
    window.addEventListener('pageshow', event => { if (event.persisted) connectStream(); });
  }

  function applyHash() {
    const [view, query] = location.hash.replace(/^#/, '').split('?');
    showView(view || 'new', false);
    const id = new URLSearchParams(query || '').get('task');
    if (view === 'live' && id && id !== state.taskId) run(() => selectTask(id, false));
  }

  async function boot() {
    bind();
    applyHash();
    renderEvents();
    renderLibrary();
    renderObservation();
    const results = await Promise.allSettled([loadHealth(), loadRoles(), loadTasks(), loadEvents(), loadLibrary()]);
    if (results[1].status === 'rejected') $('role-grid').innerHTML = blank(`无法读取角色定义：${results[1].reason.message}`);
    if (results[2].status === 'rejected') $('recent-tasks').innerHTML = '<p class="sidebar-empty">任务列表尚未读取。请确认本地服务后刷新。</p>';
    if (results[3].status === 'rejected') $('event-list').innerHTML = blank(`事件尚未读取：${results[3].reason.message}`);
    if (results[4].status === 'rejected') $('experience-list').innerHTML = blank(`经验库尚未读取：${results[4].reason.message}`);
    connectStream();
    let polling = false;
    setInterval(async () => {
      if (polling || document.hidden) return;
      polling = true;
      try {
        await Promise.allSettled(state.streamConnected ? [loadStatus()] : [loadHealth(), loadTasks(), loadEvents()]);
      } finally { polling = false; }
    }, 10000);
    setInterval(observationAge, 1000);
  }

  boot().catch(error => {
    $('connection-banner').textContent = `界面初始化失败：${error.message}`;
    $('connection-banner').classList.remove('hidden');
  });
})();
