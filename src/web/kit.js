// 网页界面类型包 · 通用组件（第一版取自益谦获客管理 public/index.html 的 enhanceSelect / attachPager / animateTabs，2026-11-24）。
// 不依赖框架：<link rel="stylesheet" href="kit.css"><script src="kit.js"></script>，之后页面上动态出现的元素也会被自动接管。
//   <select>                    → 系统下拉框（键盘可用、下方放不下往上开；原生 select 留着存值、照常发 change）
//   <input type=file>           → 系统上传按钮 + 文件名
//   <table data-paged="条">     → 分页：共 N 条 · 第 a–b 条、页码、每页条数；筛掉的行加 data-filtered="1" 再调 table.uiPager.refresh(true)
//   <div class="ui-tabs">       → 选中下划线从上一个位置滑过去（同一个 data-tabs-key 记住上一次位置，换页重画也能滑）
//   <div class="ui-seg">        → 滑块式分段控件：按钮切换 aria-pressed / aria-selected 后滑块跟过去
//   uiConfirm / uiPrompt / uiAlert → 系统对话框，代替浏览器的 confirm / prompt / alert（返回 Promise）
// 2026-11-26 补充（术语和数值见 ../vocabulary.md）：
//   <select> 超过 8 项（或带 data-search）→ 弹层顶上带搜索框，边打字边筛
//   uiBusy(btn, promise)        → 按钮加载时锁住宽度、文字换成居中转圈，旁边按钮不动
//   uiToast(msg, { action })    → 底部提示；带 action（如「撤销」）时返回 Promise：'action' | 'timeout'
//   uiDrawer({ title, content })→ 右侧抽屉，列表还看得见；Esc、点遮罩关；返回 { el, body, close }
//   <div class="ui-floatbar" data-for="#表格">  → 勾选 input[data-row] 后底部浮起批量操作条，[data-count] 显示「已选 N 项」；input[data-all] 全选当前页
//   .ui-sticky                  → 吸顶，内容滚到下面时出现细线和淡阴影
//   <span class="ui-mid" data-tail="8">长文件名</span> → 省略中间、保留结尾
//   .ui-badge[data-count] / uiKit.setCount(el, n) → 超过 99 写 99+，0 就隐藏
//   uiKit.removeRow(el)         → 先滑出淡出再移除，下面的行平滑上移
//   纯样式：.ui-swap（行尾信息和悬停操作共用一格）、.ui-stagger（子元素每个晚 50ms 入场）、.ui-pop-in（菜单从触发点展开，--ui-origin 定原点）
//   动效曲线和时长是对着 topinspo 演示逐帧量出来的，见 ../vocabulary.md「手感参数」
// React 项目不用这份：火星工作台的 src/Segmented.tsx（滑块分段）、src/Pager.tsx（分页）是同样的做法。
(function () {
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
  let seq = 0;
  const ARROW = '<svg class="ui-select-ar" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
  const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';

  // ---------- 下拉框 ----------
  function closeSelects(except) {
    $$('.ui-select.open').forEach((w) => {
      if (w === except) return;
      w.classList.remove('open');
      w.querySelector('.ui-select-btn')?.setAttribute('aria-expanded', 'false');
      w.querySelector('.ui-select-pop')?.remove();
    });
  }
  function enhanceSelect(sel) {
    if (sel.dataset.uiEnh || sel.multiple || sel.size > 1 || sel.dataset.native != null) return;
    sel.dataset.uiEnh = '1';
    const wrap = document.createElement('div');
    wrap.className = 'ui-select';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-select-btn';
    btn.id = `ui-select-${++seq}`;
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
    if (sel.id) { const lb = document.querySelector(`label[for="${CSS.escape(sel.id)}"]`); if (lb) lb.htmlFor = btn.id; }
    wrap.appendChild(btn);
    const render = () => {
      const o = sel.options[sel.selectedIndex];
      btn.disabled = sel.disabled;
      btn.innerHTML = `<span class="ui-select-v${!o || !o.value ? ' ph' : ''}">${esc(o ? o.text : '')}</span>${ARROW}`;
    };
    render();
    sel.addEventListener('change', render);
    new MutationObserver(render).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    let active = -1;
    let q = '';
    // 提示用的空选项（value 为空，如「请选择」）只当占位文字，不列进弹层
    const allOpts = () => [...sel.options].filter((o) => !o.hidden && o.value !== '' && (!o.disabled || o.selected));
    const opts = () => (q ? allOpts().filter((o) => o.text.toLowerCase().includes(q)) : allOpts());
    const hl = () => $$('li', wrap).forEach((li) => li.classList.toggle('act', +li.dataset.i === active));
    // 只滚弹层自己，不用 scrollIntoView（它会连带滚动整页）
    const showAct = () => {
      const pop = wrap.querySelector('.ui-select-pop');
      const li = pop?.querySelector('li.act');
      if (!li) return;
      const top = li.getBoundingClientRect().top - pop.getBoundingClientRect().top + pop.scrollTop;
      const head = pop.querySelector('.ui-select-q')?.offsetHeight || 0;
      if (top - head < pop.scrollTop) pop.scrollTop = top - head - 4;
      else if (top + li.offsetHeight > pop.scrollTop + pop.clientHeight) pop.scrollTop = top + li.offsetHeight - pop.clientHeight + 4;
    };
    const fill = (ul) => {
      const list = opts();
      ul.innerHTML = list.length ? list.map((o, i) => `<li role="option" data-i="${i}" aria-selected="${o.selected}" aria-disabled="${o.disabled}"${o.disabled ? ' class="dis"' : ''}><span>${esc(o.text)}</span>${o.selected ? TICK : ''}</li>`).join('') : '<li class="none">没有匹配的选项</li>';
    };
    const open = () => {
      closeSelects(wrap);
      wrap.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      q = '';
      const searchable = sel.dataset.search != null || allOpts().length > 8; // 长列表顶上带搜索框（Combobox）
      active = Math.max(0, opts().indexOf(sel.options[sel.selectedIndex]));
      const pop = document.createElement(searchable ? 'div' : 'ul');
      pop.className = `ui-select-pop${searchable ? ' has-q' : ''}`;
      let ul = pop;
      if (searchable) {
        pop.innerHTML = `<input class="ui-select-q" type="text" placeholder="搜索" aria-label="搜索选项" autocomplete="off"><ul></ul>`;
        ul = pop.querySelector('ul');
        const qi = pop.querySelector('input');
        qi.addEventListener('input', () => { q = qi.value.trim().toLowerCase(); active = 0; fill(ul); hl(); });
        qi.addEventListener('keydown', onKey);
      }
      ul.setAttribute('role', 'listbox');
      fill(ul);
      wrap.appendChild(pop);
      const r = pop.getBoundingClientRect();
      wrap.classList.toggle('up', r.bottom > window.innerHeight - 8 && btn.getBoundingClientRect().top > r.height + 8); // 下面放不下就往上开
      hl();
      showAct();
      if (searchable) pop.querySelector('input').focus({ preventScroll: true });
      pop.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
      pop.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li && !li.classList.contains('dis')) choose(+li.dataset.i); });
      pop.addEventListener('mousemove', (e) => { const li = e.target.closest('li[data-i]'); if (li) { active = +li.dataset.i; hl(); } });
    };
    const choose = (i) => {
      const o = opts()[i];
      if (!o || o.disabled) return;
      const changed = sel.value !== o.value;
      sel.value = o.value;
      closeSelects();
      btn.focus();
      if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
      render();
    };
    btn.addEventListener('click', () => (wrap.classList.contains('open') ? closeSelects() : open()));
    function onKey(e) {
      const isOpen = wrap.classList.contains('open');
      const inQ = e.target.classList?.contains('ui-select-q');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) return open();
        const n = opts().length;
        if (!n) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        hl();
        showAct();
      } else if ((e.key === 'Enter' || (e.key === ' ' && !inQ)) && isOpen) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape' && isOpen) { e.preventDefault(); e.stopPropagation(); closeSelects(); btn.focus(); }
      else if (e.key === 'Tab') { closeSelects(); if (inQ) { e.preventDefault(); btn.focus(); } }
    }
    btn.addEventListener('keydown', onKey);
  }
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.ui-select')) closeSelects(); });

  // ---------- 上传按钮 ----------
  function enhanceFile(inp) {
    if (inp.dataset.uiEnh || inp.hidden || inp.closest('label')) return;
    inp.dataset.uiEnh = '1';
    const wrap = document.createElement('div');
    wrap.className = 'ui-file';
    inp.parentNode.insertBefore(wrap, inp);
    inp.id ||= `ui-file-${++seq}`;
    wrap.appendChild(inp);
    inp.classList.add('ui-vh');
    wrap.insertAdjacentHTML('beforeend', `<label class="ui-file-btn" for="${inp.id}">${esc(inp.dataset.label || '选择文件')}</label><span class="ui-file-n">还没选</span>`);
    inp.addEventListener('change', () => { wrap.querySelector('.ui-file-n').textContent = inp.files[0] ? [...inp.files].map((f) => f.name).join('、') : '还没选'; });
  }

  // ---------- 分页 ----------
  let pageSize = Number(store.get('ui-pgsize')) || 20;
  function pageNums(cur, pages) {
    const out = [];
    for (let i = 1; i <= pages; i++) {
      if (i === 1 || i === pages || Math.abs(i - cur) <= 1) out.push(i);
      else if (out[out.length - 1] !== '…') out.push('…');
    }
    return out;
  }
  function attachPager(table) {
    if (table.uiPager) return;
    const unit = table.dataset.paged || '条';
    const st = { page: 1, size: Number(table.dataset.pgsize) || pageSize };
    const box = document.createElement('div');
    box.className = 'ui-pager';
    (table.closest('.ui-table-wrap') || table).after(box);
    const all = () => [...(table.tBodies[0]?.rows || [])];
    const rows = () => all().filter((tr) => !tr.dataset.empty && tr.dataset.filtered !== '1');
    const render = () => {
      const list = rows();
      const total = list.length;
      const pages = Math.max(1, Math.ceil(total / st.size));
      st.page = Math.min(Math.max(1, st.page), pages);
      const a = (st.page - 1) * st.size;
      all().forEach((tr) => { if (tr.dataset.filtered === '1') tr.hidden = true; });
      list.forEach((tr, i) => { tr.hidden = i < a || i >= a + st.size; });
      if (!total) { box.innerHTML = ''; box.hidden = true; return; } // 空列表不显示「第 0 条」
      box.hidden = false;
      const nums = pageNums(st.page, pages).map((n) => (n === '…' ? '<span class="ui-pgdots">…</span>' : `<button type="button" class="ui-pgb" data-pg="${n}"${n === st.page ? ' aria-current="page"' : ''}>${n}</button>`)).join('');
      box.innerHTML = `<span class="ui-pager-info">共 ${total} ${esc(unit)}${pages > 1 ? `<span> · 第 ${a + 1}–${Math.min(total, a + st.size)} ${esc(unit)}</span>` : ''}</span>`
        + (pages > 1 ? `<div class="ui-pages"><button type="button" class="ui-pgb" data-pg="prev"${st.page <= 1 ? ' disabled' : ''} aria-label="上一页"><svg viewBox="0 0 16 16"><path d="M10 4L6 8l4 4"/></svg></button>${nums}<button type="button" class="ui-pgb" data-pg="next"${st.page >= pages ? ' disabled' : ''} aria-label="下一页"><svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4"/></svg></button></div>` : '')
        + (total > 20 ? `<div class="ui-pgsize"><select data-ui-pgsize aria-label="每页条数">${[20, 50, 100].map((n) => `<option value="${n}"${n === st.size ? ' selected' : ''}>每页 ${n} ${esc(unit)}</option>`).join('')}</select></div>` : '');
      box.querySelectorAll('select').forEach(enhanceSelect);
    };
    const top = () => { const r = table.getBoundingClientRect(); if (r.top < 0) window.scrollBy({ top: r.top - 90 }); };
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pg]');
      if (!b || b.disabled) return;
      const v = b.dataset.pg;
      st.page = v === 'prev' ? st.page - 1 : v === 'next' ? st.page + 1 : Number(v);
      render();
      top();
      box.querySelector(`[data-pg="${v}"]:not(:disabled)`)?.focus() || box.querySelector('[aria-current="page"]')?.focus();
    });
    box.addEventListener('change', (e) => {
      if (!e.target.matches('[data-ui-pgsize]')) return;
      st.size = Number(e.target.value);
      st.page = 1;
      pageSize = st.size;
      store.set('ui-pgsize', String(st.size));
      render();
      top();
    });
    // 表体被重新渲染（换数据、换整个 tbody）时自动重算并回到第 1 页；翻页只改 hidden，不会触发这里
    new MutationObserver((ms) => { if (ms.some((m) => m.target === table || m.target.tagName === 'TBODY')) { st.page = 1; render(); } })
      .observe(table, { childList: true, subtree: true });
    table.uiPager = { refresh(resetPage) { if (resetPage) st.page = 1; render(); }, state: st };
    render();
  }

  // ---------- 页签下划线 ----------
  const TAB_POS = {};
  function placeInd(ind, el, animate) {
    const sel = el.querySelector('[role=tab][aria-selected="true"]');
    if (!sel) { ind.hidden = true; return null; }
    ind.hidden = false;
    const to = { x: sel.offsetLeft, w: sel.offsetWidth };
    if (!animate) ind.style.transition = 'none';
    ind.style.width = `${to.w}px`;
    ind.style.transform = `translateX(${to.x}px)`;
    if (!animate) { void ind.offsetWidth; ind.style.transition = ''; }
    return to;
  }
  function animateTabs(el) {
    if (el.uiInd) return;
    const ind = document.createElement('span');
    ind.className = 'ui-tabs-ind';
    ind.setAttribute('aria-hidden', 'true');
    el.appendChild(ind);
    el.uiInd = ind;
    const key = el.dataset.tabsKey || null;
    const from = key && TAB_POS[key];
    if (from) { ind.style.transition = 'none'; ind.style.width = `${from.w}px`; ind.style.transform = `translateX(${from.x}px)`; void ind.offsetWidth; ind.style.transition = ''; }
    requestAnimationFrame(() => { const to = placeInd(ind, el, !!from); if (key && to) TAB_POS[key] = to; });
    new MutationObserver(() => { const to = placeInd(ind, el, true); if (key && to) TAB_POS[key] = to; })
      .observe(el, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
  }

  // ---------- 滑块分段 ----------
  function animateSeg(el) {
    if (el.uiInd) return;
    const ind = document.createElement('span');
    ind.className = 'ui-seg-ind';
    ind.setAttribute('aria-hidden', 'true');
    el.prepend(ind);
    el.uiInd = ind;
    const place = (animate) => {
      const b = el.querySelector(':scope > button[aria-pressed="true"], :scope > button[aria-selected="true"]');
      if (!b) { ind.hidden = true; return; }
      ind.hidden = false;
      if (!animate) ind.style.transition = 'none';
      ind.style.width = `${b.offsetWidth}px`;
      ind.style.transform = `translateX(${b.offsetLeft}px)`;
      if (!animate) { void ind.offsetWidth; ind.style.transition = ''; }
    };
    requestAnimationFrame(() => place(false));
    el.addEventListener('ui-resize', () => place(false));
    new MutationObserver(() => place(true)).observe(el, { subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-selected'] });
  }

  // ---------- 系统对话框：代替 confirm / prompt / alert（开工默认件第 10 条） ----------
  // await uiConfirm('移出这位老师？\n移出后不再分到新客户') → true/false；问号前是标题，后面或换行后是说明。
  // 标题里有 删除/移出/解绑/离开 时主按钮红色、文字就是这个动作；opts.okText、opts.danger 可改。
  // await uiPrompt('活码名称', { value, placeholder, max }) → 字符串或 null；await uiAlert('已保存') → undefined。
  // Esc、点遮罩取消；Tab 只在对话框里循环；回车：在输入框里是确定，在按钮上就按那个按钮；关掉后焦点回到原来的元素。
  function uiDialog({ title, body = '', okText = '确定', cancelText = '取消', danger = false, input = null, alert = false }) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      const box = document.createElement('div');
      box.className = 'ui-dlg';
      const tid = `ui-dlg-t-${++seq}`;
      box.innerHTML = `<div class="ui-dlg-card" role="${input ? 'dialog' : 'alertdialog'}" aria-modal="true" aria-labelledby="${tid}">`
        + `<div class="ui-dlg-t" id="${tid}">${esc(title)}</div>${body ? `<div class="ui-dlg-b">${esc(body)}</div>` : ''}`
        + (input ? `<input class="ui-dlg-in" maxlength="${input.max || 60}" placeholder="${esc(input.placeholder || '')}" value="${esc(input.value || '')}" aria-label="${esc(title)}"><div class="ui-dlg-err" hidden></div>` : '')
        + `<div class="ui-dlg-a">${alert ? '' : `<button type="button" class="ui-dlg-btn" data-r="0">${esc(cancelText)}</button>`}<button type="button" class="ui-dlg-btn primary${danger ? ' danger' : ''}" data-r="1">${esc(okText)}</button></div></div>`;
      document.body.appendChild(box);
      requestAnimationFrame(() => box.classList.add('on'));
      const inp = box.querySelector('.ui-dlg-in');
      (inp || box.querySelector('[data-r="1"]')).focus();
      if (inp) inp.select();
      let closed = false;
      const done = (ok) => {
        if (closed) return;
        if (ok && inp && !inp.value.trim()) { const er = box.querySelector('.ui-dlg-err'); er.hidden = false; er.textContent = '请先填写'; inp.focus(); return; }
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        box.inert = true; // 淡出的 150ms 里不能再被点到、聚焦到
        box.classList.remove('on');
        setTimeout(() => box.remove(), 150);
        if (prev && prev.focus) prev.focus();
        resolve(alert ? undefined : input ? (ok ? inp.value.trim() : null) : ok);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        else if (e.key === 'Enter' && inp && document.activeElement === inp) { e.preventDefault(); done(true); }
        else if (e.key === 'Tab') {
          const f = [...box.querySelectorAll('button, input')];
          const i = f.indexOf(document.activeElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
        }
      };
      document.addEventListener('keydown', onKey, true);
      box.addEventListener('mousedown', (e) => { if (e.target === box) done(false); });
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); });
    });
  }
  function splitMsg(msg) {
    const m = String(msg);
    const nl = m.indexOf('\n');
    const head = nl >= 0 ? m.slice(0, nl) : m;
    const q = head.search(/[？?]/);
    if (q >= 0 && q < head.length - 1) return { title: head.slice(0, q + 1), body: (head.slice(q + 1) + (nl >= 0 ? '\n' + m.slice(nl + 1) : '')).trim() };
    return { title: head, body: nl >= 0 ? m.slice(nl + 1) : '' };
  }
  const DANGER = ['删除', '移出', '解绑', '离开', '清空', '停用'];
  function uiConfirm(msg, opts = {}) {
    const { title, body } = splitMsg(msg);
    const verb = DANGER.find((v) => title.includes(v));
    return uiDialog({ title, body, okText: opts.okText || verb || '确定', cancelText: opts.cancelText || '取消', danger: opts.danger ?? !!verb });
  }
  function uiPrompt(title, opts = {}) {
    return uiDialog({ title, body: opts.body || '', input: { value: opts.value || '', placeholder: opts.placeholder || '', max: opts.max || 30 }, okText: opts.okText || '保存' });
  }
  function uiAlert(msg, opts = {}) {
    const { title, body } = splitMsg(msg);
    return uiDialog({ title, body, okText: opts.okText || '知道了', alert: true });
  }

  // ---------- 加载按钮：锁住宽度、文字换成居中转圈（Loading Button） ----------
  // await uiBusy(btn, fetch(...))：期间按钮不可再点，宽度不变；结束后复原，返回 promise 的结果。
  // 也可以手动：uiBusy(btn, true) / uiBusy(btn, false)。
  function uiBusy(btn, work) {
    const on = (v) => {
      if (v) {
        if (btn.getAttribute('aria-busy') === 'true') return;
        if (!btn.querySelector(':scope > .ui-btn-l')) btn.innerHTML = `<span class="ui-btn-l">${btn.innerHTML}</span>`;
        btn.style.width = `${btn.getBoundingClientRect().width}px`;
        btn.setAttribute('aria-busy', 'true');
        btn.dataset.uiWasDisabled = btn.disabled ? '1' : '';
        btn.insertAdjacentHTML('beforeend', '<span class="ui-spin" aria-hidden="true"></span>');
        btn.style.pointerEvents = 'none';
      } else {
        btn.removeAttribute('aria-busy');
        btn.querySelector(':scope > .ui-spin')?.remove();
        btn.style.width = '';
        btn.style.pointerEvents = '';
      }
    };
    if (typeof work === 'boolean') return on(work);
    on(true);
    return Promise.resolve(work).finally(() => on(false));
  }

  // ---------- 底部提示 / 撤销提示（Undo Toast） ----------
  // uiToast('已保存')：2.4 秒后消失。
  // if (await uiToast('已归档 1 条', { action: '撤销' }) === 'action') 撤回;  带按钮的默认停 5 秒。
  function uiToast(msg, { action = '', ms } = {}) {
    let host = document.querySelector('.ui-toasts');
    if (!host) { host = document.createElement('div'); host.className = 'ui-toasts'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    const t = document.createElement('div');
    t.className = 'ui-toast';
    t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
    host.appendChild(t);
    return new Promise((resolve) => {
      let timer;
      const close = (r) => {
        clearTimeout(timer);
        if (t.classList.contains('out')) return;
        t.classList.add('out');
        setTimeout(() => t.remove(), 180);
        resolve(r);
      };
      const arm = () => { timer = setTimeout(() => close('timeout'), ms ?? (action ? 5000 : 2400)); };
      t.querySelector('button')?.addEventListener('click', () => close('action'));
      t.addEventListener('mouseenter', () => clearTimeout(timer)); // 鼠标停在上面时不消失
      t.addEventListener('mouseleave', arm);
      arm();
    });
  }

  // ---------- 右侧抽屉（Modal vs. Drawer：看详情用抽屉，确认才用对话框） ----------
  // const d = uiDrawer({ title: '任务详情', content: '<p>…</p>' 或 DOM 节点, width: 520, onClose })；d.close() 关闭。
  function uiDrawer({ title = '', content = '', width = 480, onClose } = {}) {
    const prev = document.activeElement;
    const box = document.createElement('div');
    box.className = 'ui-drawer';
    const tid = `ui-drw-t-${++seq}`;
    box.innerHTML = `<aside class="ui-drawer-p" role="dialog" aria-modal="true" aria-labelledby="${tid}" style="--w:${Number(width) || 480}px">`
      + `<div class="ui-drawer-h"><strong id="${tid}">${esc(title)}</strong><button type="button" class="ui-icon-btn" data-close aria-label="关闭"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
      + '<div class="ui-drawer-b"></div></aside>';
    const body = box.querySelector('.ui-drawer-b');
    if (content instanceof Node) body.appendChild(content); else body.innerHTML = content;
    document.body.appendChild(box);
    requestAnimationFrame(() => box.classList.add('on'));
    box.querySelector('[data-close]').focus();
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      box.inert = true;
      box.classList.remove('on');
      setTimeout(() => box.remove(), 280);
      if (prev && prev.focus) prev.focus();
      onClose?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (document.activeElement?.closest('.ui-select.open')) return;
        e.preventDefault(); e.stopPropagation(); close();
      } else if (e.key === 'Tab') {
        const f = [...box.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not(.ui-vh), textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    box.querySelector('[data-close]').addEventListener('click', close);
    return { el: box, body, close };
  }

  // ---------- 勾选后浮起的批量操作条（Floating Bar） ----------
  function attachFloatbar(bar) {
    if (bar.uiBound) return;
    bar.uiBound = true;
    const target = () => document.querySelector(bar.dataset.for);
    const unit = bar.dataset.unit || '项';
    const update = () => {
      const t = target();
      if (!t) return;
      const rows = [...t.querySelectorAll('input[type=checkbox][data-row]')];
      const n = rows.filter((c) => c.checked).length;
      bar.classList.toggle('on', n > 0);
      bar.inert = n === 0;
      const c = bar.querySelector('[data-count]');
      if (c) c.textContent = `已选 ${n} ${unit}`;
      const vis = rows.filter((r) => !r.closest('[hidden]'));
      t.querySelectorAll('input[type=checkbox][data-all]').forEach((a) => {
        const k = vis.filter((r) => r.checked).length;
        a.checked = vis.length > 0 && k === vis.length;
        a.indeterminate = k > 0 && k < vis.length;
      });
    };
    document.addEventListener('change', (e) => {
      const t = target();
      if (!t || !t.contains(e.target)) return;
      if (e.target.matches('input[data-all]')) t.querySelectorAll('input[type=checkbox][data-row]').forEach((r) => { if (!r.closest('[hidden]')) r.checked = e.target.checked; });
      update();
    });
    bar.uiUpdate = update;
    bar.uiClear = () => { target()?.querySelectorAll('input[type=checkbox][data-row]').forEach((r) => { r.checked = false; }); update(); };
    update();
  }

  // ---------- 吸顶：内容滚到下面时加 .stuck ----------
  function attachSticky(el) {
    if (el.uiSticky) return;
    el.uiSticky = true;
    const scroller = (() => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === 'auto' || o === 'scroll') return p; } return window; })();
    const check = () => {
      const top = parseFloat(getComputedStyle(el).top) || 0;
      const base = scroller === window ? 0 : scroller.getBoundingClientRect().top;
      const y = scroller === window ? window.scrollY : scroller.scrollTop;
      el.classList.toggle('stuck', y > 0 && el.getBoundingClientRect().top - base <= top + 0.5);
    };
    (scroller === window ? window : scroller).addEventListener('scroll', check, { passive: true });
    check();
  }

  // ---------- 中间省略（Middle Truncation） ----------
  function attachMid(el) {
    if (el.dataset.uiEnh) return;
    el.dataset.uiEnh = '1';
    const full = el.textContent.trim();
    const n = Number(el.dataset.tail) || 8;
    el.title ||= full;
    el.innerHTML = full.length > n + 2 ? `<span class="h">${esc(full.slice(0, -n))}</span><span class="t">${esc(full.slice(-n))}</span>` : `<span class="t">${esc(full)}</span>`;
  }

  // ---------- 数字角标：超过 99 写 99+，0 就隐藏 ----------
  function setCount(el, n) {
    const v = Number(n) || 0;
    el.dataset.count = String(v);
    el.textContent = v > 99 ? '99+' : String(v);
    el.hidden = v <= 0;
    if (v > 99) el.title = String(v);
  }

  // ---------- 删掉一行：先滑出淡出，再让下面的行上移（Exit Motion） ----------
  function removeRow(el) {
    return new Promise((resolve) => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.remove(); return resolve(); }
      const sibs = [];
      for (let s = el.nextElementSibling; s; s = s.nextElementSibling) sibs.push([s, s.getBoundingClientRect().top]);
      el.classList.add('ui-leaving');
      setTimeout(() => {
        el.remove();
        sibs.forEach(([s, y]) => {
          const d = y - s.getBoundingClientRect().top;
          if (!d) return;
          s.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.32,.72,0,1)' });
        });
        resolve();
      }, 220);
    });
  }

  function scan(root = document) {
    root.querySelectorAll?.('select:not([data-ui-enh])').forEach(enhanceSelect);
    root.querySelectorAll?.('input[type=file]:not([data-ui-enh])').forEach(enhanceFile);
    root.querySelectorAll?.('table[data-paged]').forEach(attachPager);
    root.querySelectorAll?.('.ui-tabs').forEach(animateTabs);
    root.querySelectorAll?.('.ui-seg').forEach(animateSeg);
    root.querySelectorAll?.('.ui-floatbar[data-for]').forEach(attachFloatbar);
    root.querySelectorAll?.('.ui-sticky').forEach(attachSticky);
    root.querySelectorAll?.('.ui-mid:not([data-ui-enh])').forEach(attachMid);
    // 错开出现：给新出现的子元素编号（已经出现过的不再动）
    root.querySelectorAll?.('.ui-stagger').forEach((el) => { [...el.children].forEach((c, i) => { if (!c.style.getPropertyValue('--ui-i')) c.style.setProperty('--ui-i', String(i)); }); });
    root.querySelectorAll?.('.ui-badge[data-count]:not([data-ui-cnt])').forEach((b) => { b.dataset.uiCnt = '1'; setCount(b, b.dataset.count); });
    root.querySelectorAll?.('.ui-fade-x:not([data-ui-enh])').forEach((el) => {
      el.dataset.uiEnh = '1';
      const end = () => el.classList.toggle('at-end', el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
      el.addEventListener('scroll', end, { passive: true });
      end();
    });
  }
  window.addEventListener('resize', () => {
    $$('.ui-tabs').forEach((el) => el.uiInd && placeInd(el.uiInd, el, false));
    $$('.ui-seg').forEach((el) => el.uiInd && el.dispatchEvent(new Event('ui-resize')));
  });
  const start = () => { scan(); new MutationObserver(() => scan()).observe(document.body, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.uiKit = { enhanceSelect, enhanceFile, attachPager, animateTabs, animateSeg, scan, uiDialog, uiConfirm, uiPrompt, uiAlert, uiBusy, uiToast, uiDrawer, attachFloatbar, attachSticky, setCount, removeRow };
  Object.assign(window, { uiConfirm, uiPrompt, uiAlert, uiBusy, uiToast, uiDrawer });
})();
