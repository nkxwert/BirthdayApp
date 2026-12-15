(() => {
  const KEY = 'birthdays.v1';
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  let items = JSON.parse(localStorage.getItem(KEY) || '[]'); // {id,name,month(0-11),day,year?,memo?}
  const now = new Date();
  let view = { y: now.getFullYear(), m: now.getMonth() };
  let selected = ymd(now.getFullYear(), now.getMonth(), now.getDate());
  let editing = null;

  const save = () => { localStorage.setItem(KEY, JSON.stringify(items)); scheduleNotifications(); };
  const onDay = (m, d) => items.filter(b => b.month === m && b.day === d);

  function render() {
    $('monthLabel').textContent = `${view.y}년 ${view.m + 1}월`;
    const first = new Date(view.y, view.m, 1).getDay();
    const start = new Date(view.y, view.m, 1 - first);
    const g = $('grid'); g.innerHTML = '';
    const todayStr = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    const rows = Math.ceil((first + new Date(view.y, view.m + 1, 0).getDate()) / 7);
    for (let i = 0; i < rows * 7; i++) {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const s = ymd(dt.getFullYear(), dt.getMonth(), dt.getDate());
      const b = document.createElement('button');
      b.className = 'day' + (dt.getMonth() !== view.m ? ' out' : '') + (s === todayStr ? ' today' : '') +
        (s === selected ? ' sel' : '') + (dt.getDay() === 0 ? ' sun-d' : dt.getDay() === 6 ? ' sat-d' : '');
      const list = onDay(dt.getMonth(), dt.getDate());
      const dots = list.slice(0, 3).map(() => '<i class="dot"></i>').join('') + (list.length > 3 ? '<span class="more">+</span>' : '');
      b.innerHTML = `<span class="num">${dt.getDate()}</span><span class="dots">${dots}</span>`;
      b.onclick = () => { selected = s; if (dt.getMonth() !== view.m) { view = { y: dt.getFullYear(), m: dt.getMonth() }; } render(); };
      g.appendChild(b);
    }
    renderSelected(); renderUpcoming();
  }

  function itemEl(b, badge) {
    const el = document.createElement('button');
    el.className = 'item';
    el.innerHTML = `<div class="avatar">${esc([...b.name][0] || '?')}</div>
      <div class="info"><div class="name">${esc(b.name)}</div>
      <div class="meta">${b.month + 1}월 ${b.day}일${b.year ? ` · ${b.year}년생` : ''}${b.memo ? ' · ' + esc(b.memo) : ''}</div></div>
      ${badge ? `<span class="badge ${badge === 'D-DAY' ? 'now' : ''}">${badge}</span>` : ''}`;
    el.onclick = () => openSheet(b);
    return el;
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function renderSelected() {
    const [y, m, d] = selected.split('-').map(Number);
    const wd = '일월화수목금토'[new Date(y, m - 1, d).getDay()];
    $('selTitle').textContent = `${m}월 ${d}일 (${wd})`;
    const box = $('selList'); box.innerHTML = '';
    const list = onDay(m - 1, d);
    if (!list.length) box.innerHTML = '<div class="empty">이 날은 등록된 생일이 없어요</div>';
    list.forEach(b => {
      const el = itemEl(b, b.year ? `${y - b.year}세` : '');
      box.appendChild(el);
    });
  }

  function nextOccur(b) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let dt = new Date(t.getFullYear(), b.month, b.day);
    if (dt < t) dt = new Date(t.getFullYear() + 1, b.month, b.day);
    return dt;
  }
  function renderUpcoming() {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const box = $('upList'); box.innerHTML = '';
    const list = items.map(b => ({ b, dt: nextOccur(b) })).sort((a, c) => a.dt - c.dt).slice(0, 5);
    if (!list.length) box.innerHTML = '<div class="empty">+ 버튼으로 첫 생일을 추가해 보세요</div>';
    list.forEach(({ b, dt }) => {
      const diff = Math.round((dt - t) / 864e5);
      box.appendChild(itemEl(b, diff === 0 ? 'D-DAY' : `D-${diff}`));
    });
  }

  // ----- sheet -----
  function fillSelects() {
    $('fMonth').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i + 1}월</option>`).join('');
    fillDays();
  }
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
    $('fMonth').value = b ? b.month : sm - 1;
    fillDays(b ? b.day : sd);
    $('fYear').value = b && b.year ? b.year : '';
    $('fMemo').value = b ? b.memo || '' : '';
    $('delBtn').classList.toggle('hidden', !b);
    $('sheet').classList.remove('hidden');
    if (!b) setTimeout(() => $('fName').focus(), 100);
  }
  const closeSheet = () => $('sheet').classList.add('hidden');

  $('fMonth').onchange = () => fillDays();
  $('fab').onclick = () => openSheet();
  $('cancelBtn').onclick = closeSheet;
  $('sheet').onclick = e => { if (e.target === $('sheet')) closeSheet(); };
  $('saveBtn').onclick = () => {
    const name = $('fName').value.trim();
    if (!name) { $('fName').focus(); $('fName').style.borderColor = 'var(--sun)'; return; }
    const rec = { id: editing ? editing.id : Date.now().toString(36), name, month: +$('fMonth').value, day: +$('fDay').value,
      year: +$('fYear').value || 0, memo: $('fMemo').value.trim() };
    if (editing) items = items.map(x => x.id === rec.id ? rec : x); else items.push(rec);
    selected = ymd(view.y, rec.month, rec.day);
    view = { y: view.y, m: rec.month };
    save(); closeSheet(); render();
  };
  $('delBtn').onclick = () => {
    if (!confirm(`${editing.name}님의 생일을 삭제할까요?`)) return;
    items = items.filter(x => x.id !== editing.id); save(); closeSheet(); render();
  };
  $('prev').onclick = () => { view = view.m === 0 ? { y: view.y - 1, m: 11 } : { y: view.y, m: view.m - 1 }; render(); };
  $('next').onclick = () => { view = view.m === 11 ? { y: view.y + 1, m: 0 } : { y: view.y, m: view.m + 1 }; render(); };
  $('todayBtn').onclick = () => { view = { y: now.getFullYear(), m: now.getMonth() }; selected = ymd(now.getFullYear(), now.getMonth(), now.getDate()); render(); };

  // ----- notifications (native only) -----
  async function scheduleNotifications() {
    const LN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
    if (!LN) return;
    try {
      const perm = await LN.requestPermissions();
      if (perm.display !== 'granted') return;
      const pending = await LN.getPending();
      if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications });
      const notifications = items.map((b, i) => ({
        id: i + 1, title: '🎂 오늘은 생일이에요!', body: `${b.name}님의 생일을 축하해 주세요`,
        schedule: { on: { month: b.month + 1, day: b.day, hour: 9, minute: 0 }, allowWhileIdle: true }
      }));
      if (notifications.length) await LN.schedule({ notifications });
    } catch (e) { console.warn(e); }
  }

  fillSelects(); render(); scheduleNotifications();
})();
