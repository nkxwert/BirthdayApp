(() => {
  'use strict';
  const KEY = 'birthdays.v1';
  const SKEY = 'settings.v1';
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };

  // ----- native plugins (only inside the Android app) -----
  const Cap = window.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const plugin = name => (native && Cap.isPluginAvailable(name) ? Cap.registerPlugin(name) : null);
  const Notifications = plugin('LocalNotifications');
  const CalendarSync = plugin('CalendarSync');
  const AppPlugin = plugin('App');

  // ----- state -----
  /** @type {{id:string,name:string,month:number,day:number,year:number,memo:string,cal?:boolean}[]} */
  let items = load(KEY, []);
  if (!Array.isArray(items)) items = [];
  const settings = Object.assign({ calSync: false, notify: true }, load(SKEY, {}));
  let now = new Date();
  let view = { y: now.getFullYear(), m: now.getMonth() };
  let selected = ymd(now.getFullYear(), now.getMonth(), now.getDate());
  let editing = null;
  let justAdded = null;
  let dragged = false;

  const PALETTE = ['#ffc9da', '#bfe3c9', '#ffe08a', '#b9dcf7', '#d9c8f5'];
  const hue = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 5; return h; };
  const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  // Feb 29 birthdays show on Feb 28 in common years.
  const onDay = (y, m, d) => items.filter(b => (b.month === m && b.day === d) ||
    (m === 1 && d === 28 && !isLeap(y) && b.month === 1 && b.day === 29));

  let lf = null; try { lf = new Intl.DateTimeFormat('ko-u-ca-chinese', { month: 'numeric', day: 'numeric' }); } catch (e) { /* no lunar */ }
  const lunar = dt => {
    if (!lf) return '';
    try {
      const p = lf.formatToParts(dt);
      const g = t => ((p.find(x => x.type === t) || {}).value || '').replace(/\D/g, '');
      return `${g('month')}/${g('day')}`;
    } catch (e) { return ''; }
  };

  function persist() {
    localStorage.setItem(KEY, JSON.stringify(items));
    scheduleNotifications();
    syncCalendar();
  }
  const saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(settings));

  // ----- overlays with open/close animation -----
  const stack = [];
  function show(id) {
    const el = $(id);
    el.classList.remove('hidden', 'closing');
    if (!stack.includes(id)) stack.push(id);
  }
  function hide(id) {
    const el = $(id);
    const i = stack.indexOf(id); if (i >= 0) stack.splice(i, 1);
    if (el.classList.contains('hidden')) return;
    el.classList.add('closing');
    setTimeout(() => { if (el.classList.contains('closing')) el.classList.add('hidden'); el.classList.remove('closing'); }, 200);
  }
  const closeAll = () => [...stack].forEach(hide);

  let toastT;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  // ----- calendar -----
  function render(dir) {
    $('monthLabel').textContent = `${view.y}년 ${view.m + 1}월`;
    $('todayNum').textContent = now.getDate();
    const g = $('grid');
    const first = new Date(view.y, view.m, 1).getDay();
    const start = new Date(view.y, view.m, 1 - first);
    const rows = Math.ceil((first + new Date(view.y, view.m + 1, 0).getDate()) / 7);
    const todayStr = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    const cellH = (g.parentElement.clientHeight || 500) / rows;
    const cap = Math.max(1, Math.floor((cellH - 48) / 20));
    g.style.setProperty('--rows', rows);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < rows * 7; i++) {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const s = ymd(dt.getFullYear(), dt.getMonth(), dt.getDate());
      const list = onDay(dt.getFullYear(), dt.getMonth(), dt.getDate());
      const shown = list.length > cap ? cap - 1 : cap;
      const b = document.createElement('button');
      b.className = 'day' + (dt.getMonth() !== view.m ? ' out' : '') + (s === todayStr ? ' today' : '') +
        (s === selected ? ' sel' : '') + (dt.getDay() === 0 ? ' sun-d' : dt.getDay() === 6 ? ' sat-d' : '');
      b.dataset.date = s;
      b.innerHTML = `<span class="num">${dt.getDate()}</span><span class="lunar">${lunar(dt)}</span><span class="names">` +
        list.slice(0, shown).map(x => `<span class="nm c${hue(x.id)}${x.id === justAdded ? ' pop' : ''}">${esc(x.name)}</span>`).join('') +
        (list.length > shown ? `<span class="nm more">+${list.length - shown}</span>` : '') + '</span>';
      b.onclick = () => onDayTap(dt, s);
      frag.appendChild(b);
    }
    g.replaceChildren(frag);
    justAdded = null;
    if (dir) { g.classList.remove('in-next', 'in-prev'); void g.offsetWidth; g.classList.add(dir > 0 ? 'in-next' : 'in-prev'); }
  }

  function onDayTap(dt, s) {
    if (dragged) return;
    selected = s;
    let dir = 0;
    if (dt.getMonth() !== view.m || dt.getFullYear() !== view.y) {
      dir = dt < new Date(view.y, view.m, 1) ? -1 : 1;
      view = { y: dt.getFullYear(), m: dt.getMonth() };
    }
    render(dir);
    if (onDay(dt.getFullYear(), dt.getMonth(), dt.getDate()).length) openDay(); else openSheet();
  }

  function move(delta) {
    const d = new Date(view.y, view.m + delta, 1);
    view = { y: d.getFullYear(), m: d.getMonth() };
    render(delta);
  }

  // ----- lists -----
  function itemEl(b, badge) {
    const el = document.createElement('button');
    el.className = 'item';
    el.innerHTML = `<div class="avatar c${hue(b.id)}">${esc([...b.name][0] || '?')}</div>
      <div class="info"><div class="name">${esc(b.name)}</div>
      <div class="meta">${b.month + 1}월 ${b.day}일${b.year ? ` · ${b.year}년생` : ''}${b.memo ? ' · ' + esc(b.memo) : ''}</div></div>
      ${badge ? `<span class="badge${badge === 'D-DAY' ? ' now' : ''}">${badge}</span>` : ''}`;
    el.onclick = () => { closeAll(); setTimeout(() => openSheet(b), 120); };
    return el;
  }

  function openDay() {
    const [y, m, d] = selected.split('-').map(Number);
    $('dayTitle').textContent = `${m}월 ${d}일 (${'일월화수목금토'[new Date(y, m - 1, d).getDay()]})`;
    const box = $('selList'); box.replaceChildren();
    const list = onDay(y, m - 1, d);
    if (!list.length) box.innerHTML = '<div class="empty">이 날은 등록된 생일이 없어요</div>';
    list.forEach(b => box.appendChild(itemEl(b, b.year ? `${y - b.year}세` : '')));
    show('daySheet');
  }

  function nextOccur(b) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const at = y => (b.month === 1 && b.day === 29 && !isLeap(y)) ? new Date(y, 1, 28) : new Date(y, b.month, b.day);
    let dt = at(t.getFullYear());
    if (dt < t) dt = at(t.getFullYear() + 1);
    return dt;
  }
  function openUp() {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const box = $('upList'); box.replaceChildren();
    const list = items.map(b => ({ b, dt: nextOccur(b) })).sort((a, c) => a.dt - c.dt).slice(0, 30);
    if (!list.length) box.innerHTML = '<div class="empty">등록된 생일이 없어요</div>';
    list.forEach(({ b, dt }) => {
      const diff = Math.round((dt - t) / 864e5);
      box.appendChild(itemEl(b, diff === 0 ? 'D-DAY' : `D-${diff}`));
    });
    show('upPanel');
  }

  // ----- add / edit -----
  $('fMonth').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i + 1}월</option>`).join('');
  function fillDays(keep) {
    const m = +$('fMonth').value, cur = keep ?? +($('fDay').value || 1);
    const max = new Date(2024, m + 1, 0).getDate();
    $('fDay').innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1}일</option>`).join('');
    $('fDay').value = Math.min(cur, max);
  }
  function openSheet(b) {
    editing = b || null;
    $('sheetTitle').textContent = b ? '생일 수정' : '생일 추가';
    const [, sm, sd] = selected.split('-').map(Number);
    $('fName').value = b ? b.name : '';
    $('fName').classList.remove('err');
    $('fMonth').value = b ? b.month : sm - 1;
    fillDays(b ? b.day : sd);
    $('fYear').value = b && b.year ? b.year : '';
    $('fMemo').value = b ? b.memo || '' : '';
    $('fCal').checked = b ? b.cal !== false : true;
    $('fCalRow').classList.toggle('hidden', !settings.calSync);
    $('delBtn').classList.toggle('hidden', !b);
    show('sheet');
  }
  function saveForm() {
    const name = $('fName').value.trim();
    if (!name) { const f = $('fName'); f.classList.remove('err'); void f.offsetWidth; f.classList.add('err'); f.focus(); return; }
    let year = parseInt($('fYear').value, 10) || 0;
    if (year && (year < 1900 || year > now.getFullYear())) { toast('출생연도를 확인해 주세요'); $('fYear').focus(); return; }
    const rec = {
      id: editing ? editing.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name, month: +$('fMonth').value, day: +$('fDay').value, year, memo: $('fMemo').value.trim(),
      cal: $('fCal').checked
    };
    if (editing) items = items.map(x => (x.id === rec.id ? rec : x)); else { items.push(rec); justAdded = rec.id; }
    const dir = rec.month === view.m ? 0 : (rec.month > view.m ? 1 : -1);
    view = { y: view.y, m: rec.month };
    selected = ymd(view.y, rec.month, Math.min(rec.day, new Date(view.y, rec.month + 1, 0).getDate()));
    persist(); hide('sheet'); render(dir);
    toast(editing ? '수정했어요' : `${name}님의 생일을 추가했어요 🎉`);
  }
  function deleteCurrent() {
    if (!editing || !confirm(`${editing.name}님의 생일을 삭제할까요?`)) return;
    items = items.filter(x => x.id !== editing.id);
    persist(); hide('sheet'); render(); toast('삭제했어요');
  }

  // ----- settings -----
  function setStatus(msg, err) { const s = $('sCalStatus'); s.textContent = msg || ''; s.classList.toggle('err', !!err); }
  function renderSettings() {
    $('sCal').checked = settings.calSync;
    $('sNoti').checked = settings.notify;
    $('sCalList').classList.toggle('hidden', !settings.calSync);
    const box = $('sCalItems'); box.replaceChildren();
    if (!items.length) box.innerHTML = '<div class="empty">등록된 생일이 없어요</div>';
    [...items].sort((a, b) => a.month - b.month || a.day - b.day).forEach(b => {
      const row = document.createElement('div');
      row.className = 'set-row';
      row.innerHTML = `<div><span class="nm-dot" style="background:${PALETTE[hue(b.id)]}"></span>${esc(b.name)} <small style="display:inline;margin:0 0 0 4px">${b.month + 1}/${b.day}</small></div>
        <label class="switch"><input type="checkbox" ${b.cal !== false ? 'checked' : ''} aria-label="${esc(b.name)} 캘린더 표시"><i></i></label>`;
      row.querySelector('input').onchange = e => {
        b.cal = e.target.checked;
        localStorage.setItem(KEY, JSON.stringify(items));
        syncCalendar();
      };
      box.appendChild(row);
    });
  }
  function openSettings() {
    renderSettings();
    if (settings.calSync && !native) setStatus('휴대폰 앱에서만 연동돼요');
    show('setSheet');
  }

  async function syncCalendar() {
    if (!settings.calSync) return;
    if (!CalendarSync) { setStatus('휴대폰 앱에서만 연동돼요'); return; }
    const list = items.filter(b => b.cal !== false).map(({ name, month, day, year, memo }) => ({ name, month, day, year: year || 0, memo: memo || '' }));
    setStatus('캘린더에 반영하는 중…');
    try {
      const r = await CalendarSync.sync({ items: list });
      setStatus(`생일 ${r.count}개가 '생일 달력' 캘린더에 표시돼요`);
    } catch (e) {
      if (e && e.code === 'DENIED') {
        settings.calSync = false; saveSettings(); renderSettings();
        setStatus('캘린더 권한을 허용해야 연동할 수 있어요', true);
      } else setStatus('캘린더 연동 중 문제가 생겼어요', true);
    }
  }
  async function setCalSync(on) {
    settings.calSync = on; saveSettings(); renderSettings();
    if (on) await syncCalendar();
    else {
      setStatus('');
      if (CalendarSync) { try { await CalendarSync.disable(); toast('캘린더에서 생일을 지웠어요'); } catch (e) { setStatus('캘린더 정리 중 문제가 생겼어요', true); } }
    }
  }

  // ----- notifications -----
  async function scheduleNotifications() {
    if (!Notifications) return;
    try {
      const pending = await Notifications.getPending();
      if (pending.notifications.length) await Notifications.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
      if (!settings.notify || !items.length) return;
      let perm = await Notifications.checkPermissions();
      if (perm.display !== 'granted') perm = await Notifications.requestPermissions();
      if (perm.display !== 'granted') return;
      const notifications = items.map((b, i) => ({
        id: i + 1, title: '🎂 오늘은 생일이에요!', body: `${b.name}님의 생일을 축하해 주세요`,
        schedule: { on: { month: b.month + 1, day: b.month === 1 && b.day === 29 ? 28 : b.day, hour: 9, minute: 0 }, allowWhileIdle: true }
      }));
      await Notifications.schedule({ notifications });
    } catch (e) { console.warn('notifications', e); }
  }

  // ----- year / month picker -----
  let ymYear = view.y;
  function renderYM(dir) {
    $('ymYear').textContent = `${ymYear}년`;
    const g = $('ymGrid');
    g.replaceChildren(...Array.from({ length: 12 }, (_, m) => {
      const b = document.createElement('button');
      const cnt = items.filter(x => x.month === m).length;
      b.className = 'ym-m' + (ymYear === view.y && m === view.m ? ' cur' : '') + (ymYear === now.getFullYear() && m === now.getMonth() ? ' now' : '');
      b.dataset.m = m;
      b.innerHTML = `${m + 1}월<span class="cnt">${cnt ? '🎂 ' + cnt : ''}</span>`;
      b.onclick = () => goTo(ymYear, m);
      return b;
    }));
    if (dir) { g.classList.remove('in-next', 'in-prev'); void g.offsetWidth; g.classList.add(dir > 0 ? 'in-next' : 'in-prev'); }
  }
  function goTo(y, m) {
    const dir = Math.sign(new Date(y, m, 1) - new Date(view.y, view.m, 1));
    view = { y, m };
    hide('ymSheet');
    render(dir);
  }
  function openYM() { ymYear = view.y; renderYM(); show('ymSheet'); }
  function editYear() {
    const btn = $('ymYear');
    if (btn.querySelector('input')) return;
    btn.innerHTML = `<input type="number" inputmode="numeric" min="1900" max="2200" value="${ymYear}" aria-label="연도 입력">`;
    const inp = btn.querySelector('input');
    inp.focus(); inp.select();
    const done = () => {
      const v = parseInt(inp.value, 10);
      if (v >= 1900 && v <= 2200 && v !== ymYear) { const d = Math.sign(v - ymYear); ymYear = v; renderYM(d); } else renderYM();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
    inp.addEventListener('blur', done, { once: true });
  }
  $('monthBtn').onclick = e => { e.stopPropagation(); openYM(); };
  $('ymPrev').onclick = () => { ymYear--; renderYM(-1); };
  $('ymNext').onclick = () => { ymYear++; renderYM(1); };
  $('ymYear').onclick = editYear;
  $('ymToday').onclick = () => { selected = ymd(now.getFullYear(), now.getMonth(), now.getDate()); goTo(now.getFullYear(), now.getMonth()); };
  $('ymClose').onclick = () => hide('ymSheet');

  // ----- gestures -----
  (() => {
    let sx = 0, sy = 0, on = false;
    const cal = $('cal');
    cal.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; on = true; dragged = false; });
    cal.addEventListener('pointerup', e => {
      if (!on) return; on = false;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.3) { dragged = true; if (dy > 0) openUp(); }
      else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.3) { dragged = true; move(dx < 0 ? 1 : -1); }
    });
    cal.addEventListener('pointercancel', () => { on = false; });
    let py = null; const pn = $('panel');
    pn.addEventListener('pointerdown', e => { py = e.clientY; });
    pn.addEventListener('pointerup', e => { if (py !== null && py - e.clientY > 60) hide('upPanel'); py = null; });
  })();

  // ----- wiring -----
  $('prev').onclick = () => move(-1);
  $('next').onclick = () => move(1);
  $('todayBtn').onclick = () => {
    const same = view.y === now.getFullYear() && view.m === now.getMonth();
    const dir = same ? 0 : (new Date(now.getFullYear(), now.getMonth(), 1) > new Date(view.y, view.m, 1) ? 1 : -1);
    view = { y: now.getFullYear(), m: now.getMonth() };
    selected = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    render(dir);
    const t = document.querySelector('.day.today'); if (t) t.classList.add('pulse');
  };
  $('fab').onclick = () => openSheet();
  $('setBtn').onclick = openSettings;
  $('pullBtn').onclick = openUp;
  $('upClose').onclick = () => hide('upPanel');
  $('dayClose').onclick = () => hide('daySheet');
  $('dayAdd').onclick = () => { hide('daySheet'); setTimeout(() => openSheet(), 120); };
  $('cancelBtn').onclick = () => hide('sheet');
  $('saveBtn').onclick = saveForm;
  $('delBtn').onclick = deleteCurrent;
  $('setClose').onclick = () => hide('setSheet');
  $('fMonth').onchange = () => fillDays();
  $('fName').addEventListener('keydown', e => { if (e.key === 'Enter') saveForm(); });
  $('sCal').onchange = e => setCalSync(e.target.checked);
  $('sNoti').onchange = e => { settings.notify = e.target.checked; saveSettings(); scheduleNotifications(); };
  ['upPanel', 'daySheet', 'sheet', 'setSheet', 'ymSheet'].forEach(id => $(id).addEventListener('click', e => { if (e.target === $(id)) hide(id); }));

  // Android back button closes the top overlay before leaving the app.
  if (AppPlugin) {
    AppPlugin.addListener('backButton', () => {
      if (stack.length) hide(stack[stack.length - 1]);
      else AppPlugin.minimizeApp();
    });
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && stack.length) hide(stack[stack.length - 1]); });

  // Keep "today" correct when the app is resumed on a later day.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const n = new Date();
    if (n.toDateString() !== now.toDateString()) { now = n; render(); }
  });
  let rT; window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => render(), 150); });

  render();
  if (!localStorage.getItem('hinted')) { $('cal').classList.add('hint'); localStorage.setItem('hinted', '1'); }
  scheduleNotifications();
  syncCalendar();
})();
