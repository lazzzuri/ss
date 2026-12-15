/* Blackjack Basic Strategy Coach — content script.
 * Floating, draggable panel. You tap your cards + the dealer's upcard;
 * it shows the mathematically correct basic-strategy move.
 * No screen reading, no automation, no network calls. Pure lookup math.
 *
 * Tables: 4–8 decks. Toggles for H17 (dealer hits soft 17), late surrender,
 * and DAS (double after split). Default profile: S17 + DAS + late surrender.
 */
(function () {
  if (window.__bjCoachLoaded) return;
  window.__bjCoachLoaded = true;

  // ---------------------------------------------------------------- settings
  const S = { h17: false, surrender: true, das: true };

  // ----------------------------------------------------------- strategy core
  // Card values: Ace = 11, tens = 10, others = pip. Dealer upcard same (A=11).
  function handValue(cards) {
    let total = 0, aces = 0;
    for (const c of cards) { total += c; if (c === 11) aces++; }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
  }

  const M = { HIT: 'HIT', STAND: 'STAND', DOUBLE: 'DOUBLE', SPLIT: 'SPLIT', SUR: 'SURRENDER', BJ: 'BLACKJACK' };

  // DOUBLE if allowed, else fall back.
  function dbl(canDouble, fb) {
    return canDouble ? { move: M.DOUBLE } : { move: fb, note: 'Дабл только на первых двух картах → ' + ru(fb) };
  }

  function pairMove(p, d) {
    // returns a decision, or null to treat as an ordinary total
    if (p === 11) return { move: M.SPLIT };           // A,A
    if (p === 10) return null;                        // 10,10 -> hard 20 (stand)
    if (p === 9) return (d === 7 || d === 10 || d === 11) ? { move: M.STAND } : { move: M.SPLIT };
    if (p === 8) return { move: M.SPLIT };            // 8,8 always
    if (p === 7) return (d >= 2 && d <= 7) ? { move: M.SPLIT } : null;
    if (p === 6) { if (d >= 2 && d <= 6) { if (!S.das && d === 2) return null; return { move: M.SPLIT }; } return null; }
    if (p === 5) return null;                         // -> hard 10
    if (p === 4) return (S.das && (d === 5 || d === 6)) ? { move: M.SPLIT } : null;
    if (p === 3 || p === 2) { if (d >= 2 && d <= 7) { if (!S.das && (d === 2 || d === 3)) return null; return { move: M.SPLIT }; } return null; }
    return null;
  }

  function hardMove(t, d, canDouble) {
    if (t >= 17) return { move: M.STAND };
    if (t <= 8) return { move: M.HIT };
    if (t === 9) return (d >= 3 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT };
    if (t === 10) return (d >= 2 && d <= 9) ? dbl(canDouble, M.HIT) : { move: M.HIT };
    if (t === 11) { if (S.h17) return dbl(canDouble, M.HIT); return (d !== 11) ? dbl(canDouble, M.HIT) : { move: M.HIT }; }
    if (t === 12) return (d >= 4 && d <= 6) ? { move: M.STAND } : { move: M.HIT };
    // 13..16
    return (d >= 2 && d <= 6) ? { move: M.STAND } : { move: M.HIT };
  }

  function softMove(t, d, canDouble) {
    if (t >= 20) return { move: M.STAND };            // A,9 / A,10(after not BJ)
    if (t === 19) return (S.h17 && d === 6) ? dbl(canDouble, M.STAND) : { move: M.STAND };
    if (t === 18) {
      if (d >= 3 && d <= 6) return dbl(canDouble, M.STAND);
      if (S.h17 && d === 2) return dbl(canDouble, M.STAND);
      if (d === 2 || d === 7 || d === 8) return { move: M.STAND };
      return { move: M.HIT };                          // 9,10,A
    }
    if (t === 17) return (d >= 3 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT }; // A,6
    if (t === 16 || t === 15) return (d >= 4 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT }; // A,5 / A,4
    return (d >= 5 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT }; // A,2 / A,3
  }

  function advise(cards, d) {
    if (!cards.length || !d) return null;
    const n = cards.length;
    const first2 = n === 2;
    const { total, soft } = handValue(cards);
    const canDouble = first2;
    const canSur = first2 && S.surrender;

    if (first2 && soft && total === 21) return { move: M.BJ };

    if (first2 && cards[0] === cards[1]) {
      const pr = pairMove(cards[0], d);
      if (pr) return pr;
    }

    if (canSur && !soft) {
      if (total === 16 && (d === 9 || d === 10 || d === 11)) return { move: M.SUR, note: 'Иначе — Hit' };
      if (total === 15 && d === 10) return { move: M.SUR, note: 'Иначе — Hit' };
      if (S.h17 && total === 15 && d === 11) return { move: M.SUR, note: 'Иначе — Hit' };
      if (S.h17 && total === 17 && d === 11) return { move: M.SUR, note: 'Иначе — Stand' };
    }

    return soft ? softMove(total, d, canDouble) : hardMove(total, d, canDouble);
  }

  // --------------------------------------------------------------- labels/ru
  function label(v) { return v === 11 ? 'A' : String(v); }
  function ru(m) {
    return { HIT: 'Брать (Hit)', STAND: 'Стоп (Stand)', DOUBLE: 'Удвоить (Double)', SPLIT: 'Сплит (Split)', SURRENDER: 'Сдаться (Surrender)', BLACKJACK: 'Блэкджек!' }[m] || m;
  }
  const COLOR = { HIT: '#2e9e5b', STAND: '#d23b3b', DOUBLE: '#2f7de0', SPLIT: '#8a51d6', SURRENDER: '#8a8f98', BLACKJACK: '#d4af37' };

  // ------------------------------------------------------------------- UI
  let host, shadow, visible = false, built = false;
  const state = { dealer: null, player: [] };
  const trainer = { hand: null, answered: false, right: 0, total: 0 };

  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function build() {
    host = document.createElement('div');
    host.id = '__bj-coach-host';
    host.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;display:none;';
    shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    const wrap = el('div', 'panel');
    wrap.innerHTML = TEMPLATE;
    shadow.appendChild(wrap);
    document.documentElement.appendChild(host);

    // drag by header
    const header = shadow.querySelector('.hdr');
    let dx = 0, dy = 0, dragging = false;
    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.hbtn')) return;
      dragging = true; const r = host.getBoundingClientRect();
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      host.style.left = r.left + 'px'; host.style.top = r.top + 'px'; host.style.right = 'auto';
      header.setPointerCapture(e.pointerId);
    });
    header.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      host.style.left = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - dx)) + 'px';
      host.style.top = Math.max(0, Math.min(window.innerHeight - 30, e.clientY - dy)) + 'px';
    });
    header.addEventListener('pointerup', () => { dragging = false; });

    shadow.querySelector('.close').addEventListener('click', toggle);
    shadow.querySelector('.collapse').addEventListener('click', () => {
      shadow.querySelector('.body').classList.toggle('hidden');
    });

    // settings
    bindToggle('t-h17', 'h17');
    bindToggle('t-sur', 'surrender');
    bindToggle('t-das', 'das');

    // tabs
    shadow.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
      shadow.querySelectorAll('.tab').forEach(x => x.classList.remove('on'));
      t.classList.add('on');
      const which = t.dataset.tab;
      shadow.querySelector('.view-advisor').classList.toggle('hidden', which !== 'advisor');
      shadow.querySelector('.view-trainer').classList.toggle('hidden', which !== 'trainer');
      if (which === 'trainer' && !trainer.hand) deal();
    }));

    // card pickers
    buildPicker('.dealer-pick', (v) => { state.dealer = v; renderAdvisor(); });
    buildPicker('.player-pick', (v) => { state.player.push(v); renderAdvisor(); });
    shadow.querySelector('.p-clear').addEventListener('click', () => { state.player = []; renderAdvisor(); });
    shadow.querySelector('.p-undo').addEventListener('click', () => { state.player.pop(); renderAdvisor(); });
    shadow.querySelector('.d-clear').addEventListener('click', () => { state.dealer = null; renderAdvisor(); });

    // trainer buttons
    shadow.querySelectorAll('.tr-act').forEach(b => b.addEventListener('click', () => answer(b.dataset.m)));
    shadow.querySelector('.tr-next').addEventListener('click', deal);

    built = true;
    renderAdvisor();
  }

  function bindToggle(id, key) {
    const inp = shadow.getElementById(id);
    inp.checked = S[key];
    inp.addEventListener('change', () => { S[key] = inp.checked; renderAdvisor(); if (trainer.hand) { trainer.answered = false; renderTrainer(); } });
  }

  function buildPicker(sel, onPick) {
    const box = shadow.querySelector(sel);
    [11, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach(v => {
      const b = el('button', 'card', label(v));
      b.addEventListener('click', () => onPick(v));
      box.appendChild(b);
    });
  }

  function renderAdvisor() {
    if (!built) return;
    // dealer chip
    shadow.querySelector('.dealer-show').textContent = state.dealer ? label(state.dealer) : '—';
    // player chips
    const pc = shadow.querySelector('.player-show');
    pc.innerHTML = '';
    state.player.forEach(v => pc.appendChild(el('span', 'chip', label(v))));
    if (!state.player.length) pc.appendChild(el('span', 'muted', 'нажми свои карты'));

    const out = shadow.querySelector('.result');
    const sub = shadow.querySelector('.result-sub');
    const dec = advise(state.player, state.dealer);
    if (!dec) {
      out.textContent = '—'; out.style.color = 'var(--ink)';
      sub.textContent = state.dealer ? 'добавь свои карты' : 'укажи карту дилера';
      return;
    }
    out.textContent = ru(dec.move);
    out.style.color = COLOR[dec.move] || 'var(--ink)';
    const hv = handValue(state.player);
    let line = (hv.soft ? 'мягкие ' : '') + hv.total;
    if (dec.note) line += ' · ' + dec.note;
    sub.textContent = line;
  }

  // ------------------------------------------------------------- trainer
  function randCard() { const d = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10, 11]; return d[Math.floor(Math.random() * d.length)]; }
  function deal() {
    trainer.hand = { player: [randCard(), randCard()], dealer: randCard() };
    trainer.answered = false;
    renderTrainer();
  }
  function answer(m) {
    if (!trainer.hand || trainer.answered) return;
    const dec = advise(trainer.hand.player, trainer.hand.dealer);
    const correct = dec.move === M.BJ ? M.STAND : dec.move; // treat BJ as stand for scoring
    trainer.answered = true;
    trainer.total++;
    if (m === correct) trainer.right++;
    renderTrainer(m, correct);
  }
  function renderTrainer(picked, correct) {
    if (!built) return;
    const h = trainer.hand; if (!h) return;
    shadow.querySelector('.tr-dealer').textContent = label(h.dealer);
    const pc = shadow.querySelector('.tr-player'); pc.innerHTML = '';
    h.player.forEach(v => pc.appendChild(el('span', 'chip', label(v))));
    const hv = handValue(h.player);
    shadow.querySelector('.tr-total').textContent = (hv.soft ? 'мягкие ' : '') + hv.total;

    const isPair = h.player[0] === h.player[1];
    shadow.querySelector('[data-m="SPLIT"]').style.display = isPair ? '' : 'none';
    shadow.querySelector('[data-m="SURRENDER"]').style.display = S.surrender ? '' : 'none';

    const fb = shadow.querySelector('.tr-fb');
    if (trainer.answered) {
      const dec = advise(h.player, h.dealer);
      const right = dec.move === M.BJ ? M.STAND : dec.move;
      const ok = picked === right;
      fb.innerHTML = (ok ? '<b style="color:#2e9e5b">Верно</b>' : '<b style="color:#d23b3b">Мимо</b>') +
        ' — правильно: <b style="color:' + (COLOR[right] || '#fff') + '">' + ru(right) + '</b>';
      shadow.querySelector('.tr-next').style.display = '';
    } else {
      fb.textContent = 'Твой ход?';
      shadow.querySelector('.tr-next').style.display = 'none';
    }
    const acc = trainer.total ? Math.round(100 * trainer.right / trainer.total) : 0;
    shadow.querySelector('.tr-score').textContent = trainer.right + '/' + trainer.total + ' (' + acc + '%)';
  }

  function toggle() {
    if (!built) build();
    visible = !visible;
    host.style.display = visible ? 'block' : 'none';
  }

  chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'toggle') toggle(); });

  // ------------------------------------------------------------------ CSS/HTML
  const CSS = `
  :host{all:initial}
  *{box-sizing:border-box;font-family:'Segoe UI',system-ui,Arial,sans-serif}
  .panel{--bg:#0a4a30;--bg2:#0b5d3b;--ink:#f3f6f1;--gold:#d4af37;--line:rgba(255,255,255,.14);
    width:300px;background:var(--bg);color:var(--ink);border:1px solid var(--line);
    border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden;font-size:14px}
  .hdr{display:flex;align-items:center;gap:8px;padding:9px 10px;background:var(--bg2);
    border-bottom:1px solid var(--line);cursor:move;user-select:none}
  .hdr .ttl{font-weight:700;font-size:13px;letter-spacing:.2px;flex:1}
  .hdr .ttl span{color:var(--gold)}
  .hbtn{cursor:pointer;background:transparent;border:0;color:var(--ink);font-size:15px;
    width:24px;height:24px;border-radius:6px;line-height:1}
  .hbtn:hover{background:rgba(255,255,255,.12)}
  .body{padding:10px}
  .body.hidden{display:none}
  .sets{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:12px}
  .sets label{display:flex;align-items:center;gap:4px;cursor:pointer}
  .tabs{display:flex;gap:6px;margin-bottom:10px}
  .tab{flex:1;cursor:pointer;padding:6px;border:1px solid var(--line);background:transparent;
    color:var(--ink);border-radius:8px;font-weight:600}
  .tab.on{background:var(--gold);color:#1a1200;border-color:var(--gold)}
  .hidden{display:none}
  .lab{font-size:11px;text-transform:uppercase;letter-spacing:.6px;opacity:.7;margin:6px 0 4px}
  .pick{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}
  .card{cursor:pointer;padding:7px 0;border:1px solid var(--line);background:rgba(255,255,255,.04);
    color:var(--ink);border-radius:6px;font-weight:700;font-size:13px}
  .card:hover{background:var(--gold);color:#1a1200}
  .row{display:flex;align-items:center;gap:8px;margin:4px 0}
  .show{min-height:26px;display:flex;flex-wrap:wrap;gap:4px;align-items:center}
  .dealer-show{font-weight:800;font-size:18px;color:var(--gold)}
  .chip{display:inline-block;min-width:24px;text-align:center;padding:3px 6px;border-radius:6px;
    background:#fff;color:#111;font-weight:800;font-size:13px}
  .muted{opacity:.5;font-size:12px}
  .mini{cursor:pointer;font-size:11px;padding:3px 7px;border:1px solid var(--line);background:transparent;
    color:var(--ink);border-radius:6px}
  .mini:hover{background:rgba(255,255,255,.1)}
  .result-box{margin-top:10px;padding:12px;border-radius:10px;background:rgba(0,0,0,.25);text-align:center}
  .result{font-size:26px;font-weight:900;letter-spacing:.3px}
  .result-sub{font-size:12px;opacity:.75;margin-top:2px}
  .foot{font-size:10.5px;opacity:.6;margin-top:9px;line-height:1.4;border-top:1px solid var(--line);padding-top:7px}
  .tr-table{text-align:center;padding:10px;background:rgba(0,0,0,.22);border-radius:10px;margin-bottom:10px}
  .tr-dealer{font-size:22px;font-weight:900;color:var(--gold)}
  .tr-player{justify-content:center;margin-top:6px}
  .tr-total{font-size:12px;opacity:.75;margin-top:3px}
  .tr-acts{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
  .tr-act{cursor:pointer;padding:9px;border:1px solid var(--line);background:rgba(255,255,255,.05);
    color:var(--ink);border-radius:8px;font-weight:700}
  .tr-act:hover{background:rgba(255,255,255,.14)}
  .tr-fb{text-align:center;margin:9px 0;min-height:18px;font-size:13px}
  .tr-next{width:100%;cursor:pointer;padding:9px;border:0;background:var(--gold);color:#1a1200;
    border-radius:8px;font-weight:800}
  .tr-score{text-align:center;font-size:12px;opacity:.8;margin-top:8px}
  `;

  const TEMPLATE = `
  <div class="hdr">
    <div class="ttl">♠ Blackjack <span>Coach</span></div>
    <button class="hbtn collapse" title="Свернуть">▾</button>
    <button class="hbtn close" title="Закрыть">✕</button>
  </div>
  <div class="body">
    <div class="sets">
      <label><input type="checkbox" id="t-h17"> дилер берёт soft 17</label>
      <label><input type="checkbox" id="t-sur"> surrender</label>
      <label><input type="checkbox" id="t-das"> DAS</label>
    </div>
    <div class="tabs">
      <button class="tab on" data-tab="advisor">Советчик</button>
      <button class="tab" data-tab="trainer">Тренажёр</button>
    </div>

    <div class="view-advisor">
      <div class="lab">Карта дилера</div>
      <div class="pick dealer-pick"></div>
      <div class="row"><div class="show dealer-show">—</div><button class="mini d-clear">сброс</button></div>

      <div class="lab">Твои карты</div>
      <div class="pick player-pick"></div>
      <div class="row">
        <div class="show player-show"></div>
      </div>
      <div class="row">
        <button class="mini p-undo">← убрать</button>
        <button class="mini p-clear">очистить</button>
      </div>

      <div class="result-box">
        <div class="result">—</div>
        <div class="result-sub">укажи карту дилера</div>
      </div>
      <div class="foot">Базовая стратегия, 4–8 колод. Она минимизирует перевес казино (~0,5%), но не делает блэкджек выигрышной игрой. Карты вводишь сам — панель ничего не читает с экрана.</div>
    </div>

    <div class="view-trainer hidden">
      <div class="tr-table">
        <div class="lab">Дилер</div>
        <div class="tr-dealer">—</div>
        <div class="lab" style="margin-top:8px">Ты</div>
        <div class="show tr-player"></div>
        <div class="tr-total"></div>
      </div>
      <div class="tr-acts">
        <button class="tr-act" data-m="HIT">Брать</button>
        <button class="tr-act" data-m="STAND">Стоп</button>
        <button class="tr-act" data-m="DOUBLE">Удвоить</button>
        <button class="tr-act" data-m="SPLIT">Сплит</button>
        <button class="tr-act" data-m="SURRENDER">Сдаться</button>
      </div>
      <div class="tr-fb">Твой ход?</div>
      <button class="tr-next" style="display:none">Следующая раздача →</button>
      <div class="tr-score">0/0 (0%)</div>
    </div>
  </div>`;
})();
