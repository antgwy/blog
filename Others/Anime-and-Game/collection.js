'use strict';

const API = '/api/collection/';
const app = document.querySelector('#ag-app');
const kinds = {anime: '番剧', game: '游戏'};
const statuses = {
  anime: {wish: '想看', doing: '在看', done: '看过', hold: '搁置', dropped: '抛弃'},
  game: {wish: '想玩', doing: '在玩', done: '玩过', hold: '搁置', dropped: '抛弃'},
};
const sorts = {release_desc: '发行日期', rating_desc: '评分', title: '标题'};
const state = {items: [], offline: false, token: null, selecting: false, selected: new Set()};
let result;
let toolbar;
let feedback;
let statistics;

function node(tag, className = '', value = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}

function button(label, action, className = '') {
  const element = node('button', className, label);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function select(label, options, value, action) {
  const input = node('select');
  input.setAttribute('aria-label', label);
  for (const [key, name] of options) {
    const option = node('option', '', name);
    option.value = key;
    input.append(option);
  }
  input.value = value;
  input.addEventListener('change', () => action(input.value));
  return input;
}

function announce(message) {
  feedback.textContent = message;
}

async function request(path, method = 'GET', body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  const response = await fetch(API + path, {method, headers, body: body === undefined ? undefined : JSON.stringify(body)});
  if (!response.ok) {
    if (response.status === 401 && path !== 'auth/login') {
      state.token = null;
      sessionStorage.removeItem('ag-token');
      if (toolbar) {
        renderControls();
        renderItems();
      }
    }
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || '无法连接收藏接口');
  }
  return response.json();
}

function readHash() {
  const hash = new URLSearchParams(location.hash.slice(1));
  state.kind = hash.get('kind') === 'game' ? 'game' : 'anime';
  state.status = Object.hasOwn(statuses[state.kind], hash.get('status')) ? hash.get('status') : '';
  state.q = hash.get('q') || '';
  state.tag = hash.get('tag') || '';
  state.year = hash.get('year') || '';
  state.sort = Object.hasOwn(sorts, hash.get('sort')) ? hash.get('sort') : 'release_desc';
  state.group = hash.get('group') === 'year' ? 'year' : 'status';
  state.view = ['wall', 'list'].includes(hash.get('view')) ? hash.get('view') : '';
  state.item = Number(hash.get('item')) || null;
  state.ids = (hash.get('ids') || '').split(',').map(Number).filter(id => id > 0);
  state.only = hash.get('only') === '1' || hash.get('only') === 'true';
  state.open = hash.has('open') ? new Set(hash.get('open').split(',').filter(Boolean)) : null;
}

function urlForState() {
  const hash = new URLSearchParams();
  for (const key of ['kind', 'status', 'q', 'tag', 'year', 'sort', 'group', 'view', 'item']) {
    if (state[key]) hash.set(key, state[key]);
  }
  if (state.open) hash.set('open', [...state.open].join(','));
  if (state.only) hash.set('only', '1');
  if (state.ids.length) hash.set('ids', state.ids.join(','));
  const url = new URL(location.href);
  url.hash = hash.toString();
  return url.href;
}

function sync() {
  history.replaceState(null, '', urlForState());
}

function change(key, value) {
  state[key] = value;
  if (key === 'kind') {
    state.tag = '';
    state.year = '';
    state.ids = [];
    state.only = false;
  }
  if (key === 'group' || key === 'kind') state.open = null;
  if (key !== 'view') state.item = null;
  sync();
  if (key !== 'q') renderControls();
  renderItems();
}

const yearOf = item => /^\d{4}/.exec(item.release_date)?.[0] || '';
const openGroup = (item) => state.group === 'year' ? yearOf(item) || 'unknown' : item.status;
const canWrite = () => state.token && !state.offline;
const kindItems = () => state.items.filter(item => item.kind === state.kind);

function filteredItems() {
  const q = state.q.toLowerCase();
  const items = kindItems().filter(item =>
    (!state.status || item.status === state.status) &&
    (!state.tag || item.tags.includes(state.tag)) &&
    (!state.year || yearOf(item) === state.year) &&
    (!state.only || state.ids.includes(item.id)) &&
    (!q || [item.title, item.original_title, item.review, ...item.tags]
      .some(text => (text || '').toLowerCase().includes(q))));
  if (state.sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  else if (state.sort === 'rating_desc') items.sort((a, b) => (b.rating || 0) - (a.rating || 0));
  else items.sort((a, b) => b.release_date.localeCompare(a.release_date));
  return items;
}

function toggleAll(expand) {
  state.open = new Set(expand ? filteredItems().map(openGroup) : []);
  if (!expand) state.item = null;
  sync();
  renderItems();
}

function renderControls() {
  statistics.textContent = Object.entries(kinds).map(([kind, label]) =>
    label + ' ' + state.items.filter(item => item.kind === kind).length).join(' · ');
  app.querySelector('.ag-tabs').replaceChildren(...Object.entries(kinds).map(([kind, label]) => {
    const tab = button(label, () => change('kind', kind));
    tab.setAttribute('aria-pressed', kind === state.kind);
    return tab;
  }));
  const items = kindItems();
  const years = [...new Set(items.map(yearOf).filter(Boolean))].sort().reverse();
  const tags = [...new Set(items.flatMap(item => item.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const search = node('input');
  search.type = 'search';
  search.placeholder = '搜索收藏';
  search.setAttribute('aria-label', search.placeholder);
  search.value = state.q;
  search.addEventListener('input', () => change('q', search.value));
  const chips = node('div', 'ag-chips');
  for (const [key, label] of [['', '全部状态'], ...Object.entries(statuses[state.kind])]) {
    const chip = button(label, () => change('status', key));
    chip.setAttribute('aria-pressed', key === state.status);
    chips.append(chip);
  }
  const filters = node('div', 'ag-tools');
  filters.append(search, chips,
    select('年份', [['', '全部年份'], ...years.map(year => [year, year])], state.year, value => change('year', value)),
    select('标签', [['', '全部标签'], ...tags.map(tag => [tag, tag])], state.tag, value => change('tag', value)),
    select('排序', Object.entries(sorts), state.sort, value => change('sort', value)),
    select('视图', [['', '自动布局'], ['wall', '卡片墙'], ['list', '紧凑列表']], state.view, value => change('view', value)),
    select('分组', [['status', '按状态分组'], ['year', '按年份分组']], state.group, value => change('group', value)));
  const actions = node('div', 'ag-tools');
  actions.append(button('全部展开', () => toggleAll(true)), button('全部折叠', () => toggleAll(false)),
    button('导出 JSON', download), button('复制分享链接', share), button('复制 Markdown', copyMarkdown),
    button(state.selecting ? '完成选择' : '选择条目', () => {
      state.selecting = !state.selecting;
      renderControls();
      renderItems();
    }));
  if (state.selected.size) actions.append(button('清空选择（' + state.selected.size + '）', () => {
    state.selected.clear();
    renderControls();
    renderItems();
  }));
  if (state.only) actions.append(button('显示全部条目', () => change('only', false)));
  if (canWrite()) {
    actions.append(button('新增', () => edit()), button('导入 JSON', openImport), button('退出登录', () => {
      sessionStorage.removeItem('ag-token');
      state.token = null;
      renderControls();
      renderItems();
    }));
  } else if (!state.offline) {
    actions.append(button('站长登录', openLogin));
  }
  toolbar.replaceChildren(filters, actions);
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function cover(item) {
  let hash = 0;
  for (const character of item.title) hash = (Math.imul(hash, 31) + character.codePointAt(0)) >>> 0;
  const placeholder = node('span', 'ag-cover', [...item.title][0]);
  placeholder.style.setProperty('--ag-hue', hash % 360);
  placeholder.setAttribute('aria-hidden', 'true');
  const url = safeUrl(item.cover_url);
  if (url) {
    const image = node('img');
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => image.remove(), {once: true});
    image.src = url;
    placeholder.append(image);
  }
  if (item.rating !== null) placeholder.append(node('span', 'ag-rating', item.rating));
  return placeholder;
}

function card(item) {
  const card = node('div', 'ag-card');
  const trigger = button('', () => {
    const id = 'ag-item-' + item.id;
    state.item = state.item === item.id ? null : item.id;
    sync();
    renderItems();
    document.getElementById(id)?.focus({preventScroll: true});
  });
  trigger.id = 'ag-item-' + item.id;
  trigger.setAttribute('aria-expanded', state.item === item.id);
  if (state.item === item.id) trigger.setAttribute('aria-controls', 'ag-detail-' + item.id);
  const caption = node('span', 'ag-caption');
  caption.append(node('strong', '', item.title),
    node('span', 'ag-meta', [item.subtype, yearOf(item)].filter(Boolean).join(' · ')));
  if (item.rating !== null) caption.append(node('span', 'ag-score-text', '评分 ' + item.rating + ' / 10'));
  if (item.progress_current !== null || item.progress_total !== null) {
    const label = '进度 ' + (item.progress_current ?? '—') + ' / ' + (item.progress_total ?? '—');
    caption.append(node('span', 'ag-meta', label));
    if (item.progress_total > 0) {
      const meter = node('progress');
      meter.max = item.progress_total;
      meter.value = item.progress_current ?? 0;
      meter.setAttribute('aria-label', label);
      caption.append(meter);
    }
  }
  trigger.append(cover(item), caption);
  card.append(trigger);
  if (state.selecting) {
    const label = node('label', 'ag-pick', '选择');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.selected.has(item.id);
    checkbox.setAttribute('aria-label', '选择' + item.title);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selected.add(item.id);
      else state.selected.delete(item.id);
      renderControls();
    });
    label.prepend(checkbox);
    card.append(label);
  }
  return card;
}

function details(item) {
  const panel = node('div', 'ag-detail');
  panel.id = 'ag-detail-' + item.id;
  panel.append(node('h3', '', item.title));
  for (const [label, value] of [['原名', item.original_title], ['日期', item.release_date], ['平台', item.platform]]) {
    if (value) panel.append(node('p', 'ag-meta', label + '：' + value));
  }
  const tags = node('div', 'ag-chips');
  for (const tag of item.tags) tags.append(button(tag, () => change('tag', tag)));
  if (item.legacy) tags.append(node('span', 'ag-tag', '旧记录待复核'));
  panel.append(tags, node('p', 'ag-review', item.review || '暂无简评。'));
  const links = node('div', 'ag-links');
  for (const [label, url] of [['官方页面', item.official_url], ['外部链接', item.external_url]]) {
    const href = safeUrl(url);
    if (!href) continue;
    const link = node('a', '', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    links.append(link);
  }
  if (canWrite()) links.append(button('编辑', () => edit(item)), button('删除', () => remove(item)));
  panel.append(links);
  return panel;
}

function renderItems() {
  const items = filteredItems();
  result.className = 'ag-results' + (state.view ? ' ag-' + state.view : '');
  if (!items.length) {
    result.replaceChildren(node('p', 'ag-empty', '没有符合条件的收藏。'));
    return;
  }
  const groups = new Map();
  for (const item of items) {
    const key = openGroup(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const keys = state.group === 'year'
    ? [...groups.keys()].sort((a, b) => (b === 'unknown' ? '' : b).localeCompare(a === 'unknown' ? '' : a))
    : Object.keys(statuses[state.kind]).filter(key => groups.has(key));
  const opened = new Set(state.open ?? (state.group === 'year' ? keys.filter(key => key !== 'unknown').slice(0, 2) : keys));
  const active = items.find(item => item.id === state.item);
  if (active) opened.add(openGroup(active));
  const fragment = document.createDocumentFragment();
  for (const key of keys) {
    const group = node('section', 'ag-group');
    const rows = groups.get(key);
    const expanded = opened.has(key);
    const label = state.group === 'year' ? (key === 'unknown' ? '年份未知' : key + ' 年') : statuses[state.kind][key];
    const rated = rows.filter(item => item.rating !== null);
    const mean = rated.length ? (rated.reduce((sum, item) => sum + item.rating, 0) / rated.length).toFixed(1) : '—';
    const heading = button('', () => {
      state.open = opened;
      if (expanded) {
        opened.delete(key);
        if (active && openGroup(active) === key) state.item = null;
      } else {
        opened.add(key);
      }
      sync();
      renderItems();
      document.getElementById('ag-group-' + key)?.focus({preventScroll: true});
    }, 'ag-group-button');
    heading.id = 'ag-group-' + key;
    heading.setAttribute('aria-expanded', expanded);
    heading.append(node('span', 'ag-chevron', expanded ? '▾' : '▸'), node('strong', '', label),
      node('span', 'ag-meta', rows.length + ' 项 · 平均分 ' + mean));
    group.append(heading);
    if (expanded) {
      const grid = node('div', 'ag-grid');
      const activeIndex = rows.findIndex(item => item.id === state.item);
      // Insert details after the visible row, using the same column count as CSS.
      const columns = Number(getComputedStyle(result).getPropertyValue('--ag-columns')) || 1;
      const end = activeIndex < 0 ? -1 : Math.min(rows.length - 1, (Math.floor(activeIndex / columns) + 1) * columns - 1);
      rows.forEach((item, index) => {
        grid.append(card(item));
        if (index === end) grid.append(details(rows[activeIndex]));
      });
      group.append(grid);
    }
    fragment.append(group);
  }
  result.replaceChildren(fragment);
}

async function reload() {
  const data = await request('items');
  if (!Array.isArray(data.items)) throw new Error('收藏数据格式无效');
  state.items = data.items;
  renderControls();
  renderItems();
}

function dialog(title, submitLabel, fill, submit) {
  const modal = node('dialog', 'ag-dialog');
  const form = node('form');
  const heading = node('h2', '', title);
  const fields = node('div', 'ag-fields');
  const status = node('p', 'ag-form-error');
  status.setAttribute('role', 'alert');
  const actions = node('div', 'ag-links');
  const save = node('button', '', submitLabel);
  save.type = 'submit';
  actions.append(save, button('取消', () => modal.close()));
  fill(fields);
  form.append(heading, fields, status, actions);
  modal.append(form);
  app.append(modal);
  modal.addEventListener('close', () => modal.remove(), {once: true});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = '';
    try {
      await submit(new FormData(form), status);
      modal.close();
    } catch (error) {
      status.textContent = error.message || '操作失败，请重试';
    } finally {
      save.disabled = false;
    }
  });
  modal.showModal();
}

function field(parent, name, label, input) {
  input.name = name;
  const wrapper = node('label');
  wrapper.append(node('span', '', label), input);
  parent.append(wrapper);
  return input;
}

function openLogin() {
  dialog('站长登录', '登录', fields => {
    const password = field(fields, 'password', '密码', node('input'));
    password.type = 'password';
    password.autocomplete = 'current-password';
    password.required = true;
  }, async form => {
    const data = await request('auth/login', 'POST', {password: form.get('password')});
    state.token = data.token;
    sessionStorage.setItem('ag-token', data.token);
    renderControls();
    renderItems();
    announce('登录成功。');
  });
}

function edit(item) {
  dialog(item ? '编辑条目' : '新增条目', '保存', fields => {
    field(fields, 'kind', '类别', select('类别', Object.entries(kinds), item?.kind || state.kind, updateStatus));
    const status = field(fields, 'status', '状态', select('状态', [], '', () => {}));
    function updateStatus(kind) {
      const current = status.value || item?.status || 'done';
      status.replaceChildren(...Object.entries(statuses[kind]).map(([key, label]) => new Option(label, key)));
      status.value = current;
    }
    updateStatus(item?.kind || state.kind);
    const fieldsSpec = [
      ['title', '标题'], ['original_title', '原名'], ['subtype', '类型'],
      ['release_date', '发行日期（年份或年月日）'], ['rating', '评分（1–10）', 'number'],
      ['cover_url', '封面地址', 'url'], ['official_url', '官方地址', 'url'],
      ['external_url', '外部地址', 'url'], ['tags', '标签（逗号分隔）'],
      ['progress_current', '当前进度', 'number'], ['progress_total', '总进度', 'number'],
      ['platform', '平台'],
    ];
    for (const [name, label, type = 'text'] of fieldsSpec) {
      const input = field(fields, name, label, node('input'));
      input.type = type;
      input.value = name === 'tags' ? (item?.tags || []).join('，') : (item?.[name] ?? '');
      if (type === 'number') input.min = name === 'rating' ? 1 : 0;
      if (name === 'rating') input.max = 10;
      if (name === 'title') {
        input.required = true;
        input.maxLength = 200;
      }
    }
    field(fields, 'review', '简评', node('textarea')).value = item?.review || '';
    if (item?.legacy) {
      const legacy = field(fields, 'reviewed', '标记为已复核', node('input'));
      legacy.type = 'checkbox';
    }
  }, async form => {
    const values = Object.fromEntries(form);
    if (values.reviewed) values.legacy = 0;
    delete values.reviewed;
    for (const key of ['rating', 'progress_current', 'progress_total']) {
      values[key] = values[key] === '' ? null : Number(values[key]);
    }
    values.tags = values.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean);
    const saved = await request(item ? 'items/' + item.id : 'items', item ? 'PUT' : 'POST', values);
    state.items = [...state.items.filter(row => row.id !== saved.id), saved]
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    if (saved.kind !== state.kind) change('kind', saved.kind);
    state.item = saved.id;
    sync();
    renderControls();
    renderItems();
    announce('已保存。');
  });
}

function remove(item) {
  dialog('删除条目', '确认删除', fields => {
    fields.append(node('p', '', '确定删除「' + item.title + '」？'));
  }, async () => {
    await request('items/' + item.id, 'DELETE');
    state.items = state.items.filter(row => row.id !== item.id);
    state.selected.delete(item.id);
    state.item = null;
    sync();
    renderControls();
    renderItems();
    announce('已删除。');
  });
}

function openImport() {
  dialog('导入 JSON', '导入', fields => {
    const input = field(fields, 'file', '选择收藏导出文件', node('input'));
    input.type = 'file';
    input.accept = '.json,application/json';
    input.required = true;
  }, async (form, status) => {
    let data;
    try {
      data = JSON.parse(await form.get('file').text());
    } catch {
      throw new Error('无法读取 JSON 文件');
    }
    if (!Array.isArray(data?.items)) throw new Error('文件须包含条目数组');
    const encoder = new TextEncoder();
    const batches = [];
    let batch = [];
    let size = encoder.encode('{"items":[]}').length;
    for (const item of data.items) {
      const bytes = encoder.encode(JSON.stringify(item)).length + 1;
      if (bytes + 12 > 65536) throw new Error('文件中有单条记录超过 64 KB');
      if (size + bytes > 65536) {
        batches.push(batch);
        batch = [];
        size = 12;
      }
      batch.push(item);
      size += bytes;
    }
    if (batch.length) batches.push(batch);
    let inserted = 0;
    let skipped = 0;
    try {
      for (const items of batches) {
        status.textContent = '正在导入…';
        const counts = await request('import', 'POST', {items});
        inserted += counts.inserted;
        skipped += counts.skipped;
      }
    } catch (error) {
      await reload().catch(() => {});
      throw new Error('已导入 ' + inserted + ' 项，跳过 ' + skipped + ' 项。' + error.message);
    }
    await reload();
    announce('已导入 ' + inserted + ' 项，跳过 ' + skipped + ' 项。');
  });
}

async function download() {
  try {
    const data = state.offline ? state.snapshot : await request('export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
    const link = node('a');
    link.href = url;
    link.download = 'collection.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    announce(error.message || '导出失败');
  }
}

async function copy(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    announce(success);
  } catch {
    const modal = node('dialog', 'ag-dialog');
    const area = node('textarea');
    area.value = text;
    area.readOnly = true;
    modal.append(node('p', '', '请手动复制以下内容。'), area, button('关闭', () => modal.close()));
    modal.addEventListener('close', () => modal.remove(), {once: true});
    app.append(modal);
    modal.showModal();
    area.select();
  }
}

function share() {
  const url = new URL(urlForState());
  if (state.selected.size) {
    const hash = new URLSearchParams(url.hash.slice(1));
    const selected = kindItems().filter(item => state.selected.has(item.id));
    if (!selected.length) {
      announce('请选择当前页签中的条目。');
      return;
    }
    for (const key of ['q', 'status', 'tag', 'year', 'item']) hash.delete(key);
    hash.set('ids', selected.map(item => item.id).join(','));
    hash.set('only', '1');
    hash.set('open', [...new Set(selected.map(openGroup))].join(','));
    url.hash = hash.toString();
  }
  copy(url.href, '分享链接已复制。');
}

function copyMarkdown() {
  const items = state.selected.size ? state.items.filter(item => state.selected.has(item.id)) : filteredItems();
  const markdown = items.map(item => {
    const title = item.title.replace(/[\\`*_{}\[\]<>]/g, '\\$&');
    const url = safeUrl(item.official_url) || safeUrl(item.external_url);
    const name = url ? '[' + title + '](<' + url + '>)' : title;
    const rating = item.rating === null ? '' : ' · ' + item.rating + '/10';
    return '- ' + name + ' · ' + statuses[item.kind][item.status] + rating;
  }).join('\n');
  copy(markdown, 'Markdown 已复制。');
}

async function start() {
  readHash();
  state.token = sessionStorage.getItem('ag-token');
  try {
    const data = await request('items');
    if (!Array.isArray(data.items)) throw new Error();
    state.items = data.items;
  } catch {
    try {
      const response = await fetch('./data.json', {cache: 'no-cache'});
      if (!response.ok) throw new Error();
      const snapshot = await response.json();
      if (snapshot.version !== 1 || !Array.isArray(snapshot.items)) throw new Error();
      state.offline = true;
      state.snapshot = snapshot;
      state.items = snapshot.items;
    } catch {
      app.replaceChildren(node('p', 'ag-notice', '收藏接口与离线快照均无法加载。'),
        button('重试', () => location.reload()));
      return;
    }
  }
  const header = node('div', 'ag-heading');
  statistics = node('p', 'ag-stats');
  header.append(node('h1', '', '番剧与游戏收藏'), statistics);
  toolbar = node('div', 'ag-toolbar');
  feedback = node('p', 'ag-feedback');
  feedback.setAttribute('role', 'status');
  result = node('div', 'ag-results');
  app.replaceChildren(header);
  if (state.offline) app.append(node('p', 'ag-notice', '收藏接口暂不可用，正在显示离线快照。'));
  app.append(node('div', 'ag-tabs'), toolbar, feedback, result);
  renderControls();
  renderItems();
  if (state.item) document.getElementById('ag-item-' + state.item)?.scrollIntoView({block: 'center'});
  addEventListener('hashchange', () => {
    readHash();
    renderControls();
    renderItems();
    if (state.item) document.getElementById('ag-item-' + state.item)?.scrollIntoView({block: 'center'});
  });
  for (const width of [620, 900, 1180]) {
    matchMedia('(min-width: ' + width + 'px)').addEventListener('change', renderItems);
  }
}

start();
