/* Blackjack Basic Strategy Coach — content script.
 * Three tabs:
 *   • Советчик  — tap your cards + dealer upcard, get the correct move.
 *   • Тренажёр  — practice hands, scored.
 *   • Экран     — capture the tab via getDisplayMedia and read the cards, either
 *                 locally (calibrated slots + taught rank templates) or with a
 *                 vision LLM via OpenRouter (background.js, user's own key),
 *                 then feed the verified strategy engine and show the move live.
 *
 * Strategy engine is pure lookup math (4–8 decks; H17 / surrender / DAS toggles,
 * saved between visits; "after split" flag per hand). Every two-card cell was
 * checked against exact expected values for 8 rule sets at 4, 6 and 8 decks.
 * The only network call is the optional AI mode, made by the service worker;
 * this script never sees the API key.
 *
 * Honest note: template recognition must be calibrated per site; the AI mode
 * needs no calibration but costs a fraction of a cent per frame and can misread.
 */
(function () {
  if (window.__bjCoachLoaded) return;
  window.__bjCoachLoaded = true;

  // ---------------------------------------------------------------- settings
  // Defaults fit typical live online tables (S17, DAS, no surrender); the user's
  // choices are stored in chrome.storage.local (bjRules) and restored on load.
  const S = { h17: false, surrender: false, das: true };

  // ----------------------------------------------------------- strategy core
  function handValue(cards) {
    let total = 0, aces = 0;
    for (const c of cards) { total += c; if (c === 11) aces++; }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
  }
  const M = { HIT: 'HIT', STAND: 'STAND', DOUBLE: 'DOUBLE', SPLIT: 'SPLIT', SUR: 'SURRENDER', BJ: 'BLACKJACK' };
  function dbl(canDouble, fb) {
    return canDouble ? { move: M.DOUBLE } : { move: fb, note: 'Удвоить нельзя → ' + ru(fb) };
  }
  function pairMove(p, d) {
    if (p === 11) return { move: M.SPLIT };
    if (p === 10) return null;
    if (p === 9) return (d === 7 || d === 10 || d === 11) ? { move: M.STAND } : { move: M.SPLIT };
    if (p === 8) return { move: M.SPLIT };
    if (p === 7) return (d >= 2 && d <= 7) ? { move: M.SPLIT } : null;
    if (p === 6) { if (d >= 2 && d <= 6) { if (!S.das && d === 2) return null; return { move: M.SPLIT }; } return null; }
    if (p === 5) return null;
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
    return (d >= 2 && d <= 6) ? { move: M.STAND } : { move: M.HIT };
  }
  function softMove(t, d, canDouble) {
    if (t >= 20) return { move: M.STAND };
    if (t === 19) return (S.h17 && d === 6) ? dbl(canDouble, M.STAND) : { move: M.STAND };
    if (t === 18) {
      if (d >= 3 && d <= 6) return dbl(canDouble, M.STAND);
      if (S.h17 && d === 2) return dbl(canDouble, M.STAND);
      if (d === 2 || d === 7 || d === 8) return { move: M.STAND };
      return { move: M.HIT };
    }
    if (t === 17) return (d >= 3 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT };
    if (t === 16 || t === 15) return (d >= 4 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT };
    return (d >= 5 && d <= 6) ? dbl(canDouble, M.HIT) : { move: M.HIT };
  }
  // opt.split: this hand came from a split. Then a two-card 21 is not a blackjack,
  // there is no re-split (live tables allow one split), no surrender, and a double
  // only with DAS. In every re-pair the hard/soft-total move is the best legal one.
  function advise(cards, d, opt) {
    if (!cards.length || !d) return null;
    const split = !!(opt && opt.split);
    const first2 = cards.length === 2;
    const { total, soft } = handValue(cards);
    const canDouble = first2 && (!split || S.das), canSur = first2 && S.surrender && !split;
    if (first2 && soft && total === 21) return split ? { move: M.STAND, note: '21 после сплита — не блэкджек' } : { move: M.BJ };
    let pre = '';
    if (first2 && cards[0] === cards[1]) {
      // H17 + surrender: 8,8 v A surrenders (EV -0.500 vs -0.520 for the split).
      if (canSur && S.h17 && cards[0] === 8 && d === 11) return { move: M.SUR, note: 'Иначе — Split' };
      const pr = pairMove(cards[0], d);
      if (pr && !split) return pr;
      if (pr && pr.move === M.SPLIT) pre = 'Пересплит нельзя → по сумме';
    }
    if (canSur && !soft) {
      if (total === 16 && (d === 9 || d === 10 || d === 11)) return { move: M.SUR, note: 'Иначе — Hit' };
      if (total === 15 && d === 10) return { move: M.SUR, note: 'Иначе — Hit' };
      if (S.h17 && total === 15 && d === 11) return { move: M.SUR, note: 'Иначе — Hit' };
      if (S.h17 && total === 17 && d === 11) return { move: M.SUR, note: 'Иначе — Stand' };
    }
    // Hard 16 of 3+ cards v 10: standing beats hitting at 4–8 decks (it is hit with 2 cards).
    const r = (!soft && !first2 && total === 16 && d === 10) ? { move: M.STAND, note: '16 из 3+ карт против 10' }
      : soft ? softMove(total, d, canDouble) : hardMove(total, d, canDouble);
    if (pre) return { move: r.move, note: r.note ? pre + ' · ' + r.note : pre };
    return r;
  }

  // --------------------------------------------------------------- labels
  function label(v) { return v === 11 ? 'A' : v === 0 ? '·' : String(v); }
  function ru(m) {
    return { HIT: 'Брать (Hit)', STAND: 'Стоп (Stand)', DOUBLE: 'Удвоить (Double)', SPLIT: 'Сплит (Split)', SURRENDER: 'Сдаться (Surrender)', BLACKJACK: 'Блэкджек!' }[m] || m;
  }
  const COLOR = { HIT: '#2e9e5b', STAND: '#d23b3b', DOUBLE: '#2f7de0', SPLIT: '#8a51d6', SURRENDER: '#8a8f98', BLACKJACK: '#d4af37' };

  // ========================================================== vision module
  const TW = 28, TH = 36;                 // template resolution
  const vis = {
    stream: null, video: null, track: null,
    running: false, timer: 0,
    slots: [],                            // {kind:'dealer'|'player', x,y,w,h}  fractions 0..1
    templates: [],                        // {rank, vec:number[]}
    thresh: 0.9,
    mode: 'idle',                         // 'idle' | 'dealer' | 'player' | 'teach'
    teachRank: 11,
    engine: 'ai',                         // 'templates' | 'ai'
  };
  // AI (vision LLM via OpenRouter). The key is NOT here: background.js keeps it.
  const AI_MODELS = [
    ['qwen/qwen3.7-flash', 'Qwen 3.7 Flash — дёшево, хорошо видит (по умолчанию)'],
    ['qwen/qwen4-35b-a3b', 'Qwen4 35B-A3B — ещё дешевле'],
    ['google/gemini-2.5-flash-lite', 'Gemini 2.5 Flash-Lite — дороже, надёжнее'],
    ['google/gemma-4-26b-a4b-it:free', 'Gemma 4 26B :free — бесплатно, с лимитами']
  ];
  const ai = { hasKey: false, model: AI_MODELS[0][0], auto: false, interval: 3000, busy: false, timer: 0, last: null, sig: null, spent: 0, calls: 0 };
  const frameCanvas = document.createElement('canvas');
  const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
  const tCanvas = document.createElement('canvas'); tCanvas.width = TW; tCanvas.height = TH;
  const tCtx = tCanvas.getContext('2d', { willReadFrequently: true });

  function grabFrame() {
    const v = vis.video; if (!v || !v.videoWidth) return false;
    frameCanvas.width = v.videoWidth; frameCanvas.height = v.videoHeight;
    frameCtx.drawImage(v, 0, 0, v.videoWidth, v.videoHeight);
    return true;
  }
  // downscale current frame to a JPEG data URL for the vision model (keeps cost/bytes low)
  const dlCanvas = document.createElement('canvas');
  const dlCtx = dlCanvas.getContext('2d');
  function frameToDataUrl(maxW) {
    const W = frameCanvas.width, H = frameCanvas.height; if (!W) return null;
    const s = Math.min(1, maxW / W);
    dlCanvas.width = Math.max(1, Math.round(W * s)); dlCanvas.height = Math.max(1, Math.round(H * s));
    dlCtx.drawImage(frameCanvas, 0, 0, dlCanvas.width, dlCanvas.height);
    return dlCanvas.toDataURL('image/jpeg', 0.7);
  }
  // tiny grayscale fingerprint of the frame: auto mode skips frames that did not change
  const sgCanvas = document.createElement('canvas'); sgCanvas.width = 48; sgCanvas.height = 27;
  const sgCtx = sgCanvas.getContext('2d', { willReadFrequently: true });
  function frameSig() {
    sgCtx.drawImage(frameCanvas, 0, 0, 48, 27);
    const d = sgCtx.getImageData(0, 0, 48, 27).data, g = new Uint8Array(48 * 27);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    return g;
  }
  function sigDiff(a, b) {
    if (!a || !b) return 255;
    let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  }
  // crop a fractional region of the current frame -> normalized grayscale vector
  function vecOf(fr) {
    const W = frameCanvas.width, H = frameCanvas.height;
    const sx = Math.max(0, fr.x * W), sy = Math.max(0, fr.y * H);
    const sw = Math.max(1, fr.w * W), sh = Math.max(1, fr.h * H);
    tCtx.clearRect(0, 0, TW, TH);
    tCtx.drawImage(frameCanvas, sx, sy, sw, sh, 0, 0, TW, TH);
    const d = tCtx.getImageData(0, 0, TW, TH).data;
    const n = TW * TH, g = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) { const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; g[i] = v; mean += v; }
    mean /= n; let sd = 0;
    for (let i = 0; i < n; i++) { const dv = g[i] - mean; sd += dv * dv; } sd = Math.sqrt(sd / n) || 1;
    for (let i = 0; i < n; i++) g[i] = (g[i] - mean) / sd;
    return g;
  }
  function distv(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return s / a.length; }
  function matchVec(v) {
    let best = null, bd = 1e9;
    for (const t of vis.templates) { const d = distv(v, t.vec); if (d < bd) { bd = d; best = t; } }
    if (!best) return null;
    return { rank: best.rank, dist: bd, ok: bd <= vis.thresh && best.rank !== 0 };
  }

  async function startCapture() {
    try {
      vis.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 6 }, audio: false });
    } catch (e) { setScreenStatus('Захват отменён или заблокирован (' + (e && e.name || 'ошибка') + '). Нужен https-сайт и разрешение.'); return; }
    vis.video = document.createElement('video'); vis.video.muted = true; vis.video.srcObject = vis.stream;
    try { await vis.video.play(); } catch (e) { /* ignore */ }
    vis.track = vis.stream.getVideoTracks()[0];
    vis.track.addEventListener('ended', stopCapture);
    vis.running = true;
    ai.sig = null;
    loop();
    aiSchedule();
    renderScreenControls();
    setScreenStatus(vis.engine === 'ai' ? 'Захват идёт. Жми «Прочитать ход» или включи авто.' : 'Захват идёт. Разметь слоты карт и обучи ранги.');
  }
  function stopCapture() {
    vis.running = false;
    if (vis.timer) { clearTimeout(vis.timer); vis.timer = 0; }
    if (ai.timer) { clearTimeout(ai.timer); ai.timer = 0; }
    if (vis.track) { try { vis.track.stop(); } catch (e) {} }
    if (vis.stream) { try { vis.stream.getTracks().forEach(t => t.stop()); } catch (e) {} }
    vis.stream = vis.video = vis.track = null;
    renderScreenControls();
    setScreenStatus('Захват остановлен.');
  }
  function loop() {
    if (!vis.running) return;
    if (grabFrame()) { if (vis.engine === 'templates') recognise(); else drawPreview(); }
    vis.timer = setTimeout(() => requestAnimationFrame(loop), vis.engine === 'templates' ? 180 : 400);
  }

  // ---- AI vision path ----
  // manual=true: the button (always sends). manual=false: auto timer (skips unchanged frames).
  function aiRead(manual) {
    if (ai.busy) return;
    if (!vis.running) { setScreenStatus('Сначала запусти захват экрана.'); return; }
    if (!ai.hasKey) { setScreenStatus('Нет ключа OpenRouter — нажми «Ключ OpenRouter…».'); return; }
    if (!grabFrame()) { setScreenStatus('Нет кадра.'); return; }
    const sig = frameSig();
    if (!manual && ai.last && sigDiff(sig, ai.sig) < 1.5) return;   // nothing moved on the table
    const dataUrl = frameToDataUrl(1024); if (!dataUrl) return;
    ai.busy = true; setScreenStatus('Читаю кадр нейросетью…');
    try {
      chrome.runtime.sendMessage({ type: 'llm', dataUrl, model: ai.model }, (res) => {
        ai.busy = false;
        void chrome.runtime.lastError;
        if (!res) { setScreenStatus('Нет ответа от фонового воркера (перезагрузи вкладку).'); return; }
        if (res.error) { setScreenStatus('Ошибка модели: ' + res.error); if (/Нет API-ключа/.test(res.error)) refreshKeyStatus(); return; }
        ai.sig = sig; ai.calls++;
        if (typeof res.cost === 'number') ai.spent += res.cost;
        ai.last = { player: res.player || [], dealer: res.dealer == null ? null : res.dealer };
        setScreenStatus('Прочитано · запросов ' + ai.calls + (ai.spent ? ' · потрачено $' + ai.spent.toFixed(5) : ''));
        renderAIResult();
      });
    } catch (e) { ai.busy = false; setScreenStatus('Ошибка: ' + ((e && e.message) || e) + ' (перезагрузи вкладку)'); }
  }
  function renderAIResult() {
    const out = shadow && shadow.querySelector('.scr-result');
    const sub = shadow && shadow.querySelector('.scr-sub');
    if (!out) return;
    const r = ai.last;
    if (!r) { out.textContent = '—'; out.style.color = 'var(--ink)'; sub.textContent = vis.running ? 'нажми «Прочитать ход»' : 'запусти захват экрана'; return; }
    seenDealer(r.dealer);
    const dec = advise(r.player, r.dealer, { split: state.split });
    if (!dec) { out.textContent = '—'; out.style.color = 'var(--ink)'; sub.textContent = !r.dealer ? 'не вижу карту дилера' : 'не вижу карты игрока'; return; }
    out.textContent = ru(dec.move); out.style.color = COLOR[dec.move] || 'var(--ink)';
    const hv = handValue(r.player);
    sub.textContent = (state.split ? 'после сплита · ' : '') + 'дилер ' + label(r.dealer) + ' · ты ' + r.player.map(label).join(',') + ' = ' + (hv.soft ? 'мягкие ' : '') + hv.total + (dec.note ? ' · ' + dec.note : '');
  }
  function aiSchedule() {
    clearTimeout(ai.timer); ai.timer = 0;
    if (ai.auto && vis.engine === 'ai' && vis.running) {
      ai.timer = setTimeout(function run() { aiRead(false); ai.timer = setTimeout(run, ai.interval); }, 300);
    }
  }
  function refreshKeyStatus() {
    try {
      chrome.runtime.sendMessage({ type: 'ai-status' }, (res) => {
        void chrome.runtime.lastError;
        ai.hasKey = !!(res && res.hasKey);
        const k = shadow && shadow.querySelector('.ai-key');
        if (k) { k.textContent = ai.hasKey ? 'ключ задан ✓' : 'ключ не задан'; k.style.color = ai.hasKey ? '#7ee2a8' : '#ffb3b3'; }
      });
    } catch (e) {}
  }

  function recognise() {
    const dealer = [], player = [], marks = [];
    for (const s of vis.slots) {
      const m = vis.templates.length ? matchVec(vecOf(s)) : null;
      const rank = m && m.ok ? m.rank : null;
      marks.push({ s, rank });
      if (rank) (s.kind === 'dealer' ? dealer : player).push(rank);
    }
    drawPreview(marks);
    const d = dealer[0] || null;
    seenDealer(d);
    const dec = advise(player, d, { split: state.split });
    const out = shadow && shadow.querySelector('.scr-result');
    const sub = shadow && shadow.querySelector('.scr-sub');
    if (!out) return;
    if (!vis.templates.length) { out.textContent = '—'; out.style.color = 'var(--ink)'; sub.textContent = 'сначала обучи ранги карт'; return; }
    if (!dec) { out.textContent = '—'; out.style.color = 'var(--ink)'; sub.textContent = d ? 'жду карты игрока' : 'жду карту дилера'; return; }
    out.textContent = ru(dec.move); out.style.color = COLOR[dec.move] || 'var(--ink)';
    const hv = handValue(player);
    sub.textContent = (state.split ? 'после сплита · ' : '') + 'дилер ' + label(d) + ' · ты ' + player.map(label).join(',') + ' = ' + (hv.soft ? 'мягкие ' : '') + hv.total + (dec.note ? ' · ' + dec.note : '');
  }

  // preview canvas: draw the live frame scaled, overlay slots + detected ranks
  let pcan, pctx, draft = null;
  function drawPreview(marks) {
    if (!pcan) return;
    const W = frameCanvas.width, H = frameCanvas.height;
    if (!W) return;
    const cw = pcan.clientWidth || 276;
    const ch = Math.round(cw * H / W);
    if (pcan.width !== cw || pcan.height !== ch) { pcan.width = cw; pcan.height = ch; }
    pctx.drawImage(frameCanvas, 0, 0, pcan.width, pcan.height);
    const list = marks || vis.slots.map(s => ({ s, rank: null }));
    for (const it of list) {
      const s = it.s;
      const x = s.x * pcan.width, y = s.y * pcan.height, w = s.w * pcan.width, h = s.h * pcan.height;
      pctx.lineWidth = 2;
      pctx.strokeStyle = s.kind === 'dealer' ? '#d4af37' : '#4fd08a';
      pctx.strokeRect(x, y, w, h);
      if (it.rank) {
        pctx.fillStyle = 'rgba(0,0,0,.7)'; pctx.fillRect(x, y - 14, 20, 14);
        pctx.fillStyle = '#fff'; pctx.font = '12px sans-serif'; pctx.fillText(label(it.rank), x + 3, y - 3);
      }
    }
    if (draft) {
      pctx.setLineDash([5, 4]); pctx.strokeStyle = '#fff';
      pctx.strokeRect(draft.x, draft.y, draft.w, draft.h); pctx.setLineDash([]);
    }
  }

  // ------------------------------------------------------------- persistence
  function saveVision() {
    try {
      chrome.storage && chrome.storage.local.set({
        bjVision: {
          slots: vis.slots,
          templates: vis.templates.map((t) => ({ rank: t.rank, vec: Array.from(t.vec) })),
          thresh: vis.thresh,
          engine: vis.engine,
          ai: { model: ai.model, auto: ai.auto, interval: ai.interval }
        }
      });
    } catch (e) {}
  }
  function loadVision(cb) {
    try {
      chrome.storage && chrome.storage.local.get('bjVision', (r) => {
        const v = r && r.bjVision;
        if (v) {
          vis.slots = v.slots || [];
          vis.templates = (v.templates || []).map((t) => ({ rank: t.rank, vec: Float32Array.from(t.vec) }));
          vis.thresh = v.thresh || 0.9;
          if (v.engine === 'templates' || v.engine === 'ai') vis.engine = v.engine;
          if (v.ai) { ai.model = v.ai.model || ai.model; ai.auto = !!v.ai.auto; ai.interval = v.ai.interval || 3000; }
        }
        cb && cb();
      });
    } catch (e) { cb && cb(); }
  }
  const RULE_KEYS = ['h17', 'surrender', 'das'];
  function applyRules(v) {
    if (!v) return;
    for (const k of RULE_KEYS) if (typeof v[k] === 'boolean') S[k] = v[k];
    if (!built) return;
    shadow.getElementById('t-h17').checked = S.h17;
    shadow.getElementById('t-sur').checked = S.surrender;
    shadow.getElementById('t-das').checked = S.das;
    rerenderAll();
  }
  function saveRules() {
    try { chrome.storage && chrome.storage.local.set({ bjRules: { h17: S.h17, surrender: S.surrender, das: S.das } }); } catch (e) {}
  }
  function loadRules() {
    try { chrome.storage && chrome.storage.local.get('bjRules', (r) => applyRules(r && r.bjRules)); } catch (e) {}
  }

  // ------------------------------------------------------------------- UI
  let host, shadow, visible = false, built = false;
  // split: the hand being advised came from a split (manual tick; cleared when the dealer upcard changes)
  const state = { dealer: null, player: [], split: false, lastDealer: null };
  const trainer = { hand: null, answered: false, right: 0, total: 0 };

  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function build() {
    host = document.createElement('div');
    host.id = '__bj-coach-host';
    host.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;display:none;';
    shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style'); style.textContent = CSS; shadow.appendChild(style);
    const wrap = el('div', 'panel'); wrap.innerHTML = TEMPLATE; shadow.appendChild(wrap);
    document.documentElement.appendChild(host);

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
      host.style.left = Math.max(0, Math.min(innerWidth - 60, e.clientX - dx)) + 'px';
      host.style.top = Math.max(0, Math.min(innerHeight - 30, e.clientY - dy)) + 'px';
    });
    header.addEventListener('pointerup', () => { dragging = false; });

    shadow.querySelector('.close').addEventListener('click', toggle);
    shadow.querySelector('.collapse').addEventListener('click', () => shadow.querySelector('.body').classList.toggle('hidden'));

    bindToggle('t-h17', 'h17'); bindToggle('t-sur', 'surrender'); bindToggle('t-das', 'das');

    shadow.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
      shadow.querySelectorAll('.tab').forEach(x => x.classList.remove('on')); t.classList.add('on');
      const w = t.dataset.tab;
      shadow.querySelector('.view-advisor').classList.toggle('hidden', w !== 'advisor');
      shadow.querySelector('.view-trainer').classList.toggle('hidden', w !== 'trainer');
      shadow.querySelector('.view-screen').classList.toggle('hidden', w !== 'screen');
      if (w === 'trainer' && !trainer.hand) deal();
      if (w === 'screen') refreshKeyStatus();
    }));

    buildPicker('.dealer-pick', (v) => { state.dealer = v; renderAdvisor(); });
    buildPicker('.player-pick', (v) => { state.player.push(v); renderAdvisor(); });
    shadow.querySelector('.p-clear').addEventListener('click', () => { state.player = []; renderAdvisor(); });
    shadow.querySelector('.p-undo').addEventListener('click', () => { state.player.pop(); renderAdvisor(); });
    shadow.querySelector('.d-clear').addEventListener('click', () => { state.dealer = null; state.split = false; syncSplit(); renderAdvisor(); });
    shadow.querySelectorAll('.split-chk').forEach((c) => c.addEventListener('change', () => { state.split = c.checked; syncSplit(); rerenderAll(); }));

    shadow.querySelectorAll('.tr-act').forEach(b => b.addEventListener('click', () => answer(b.dataset.m)));
    shadow.querySelector('.tr-next').addEventListener('click', deal);

    buildScreenTab();

    built = true;
    renderAdvisor();
    loadRules();
    loadVision(() => { syncScreenInputs(); renderScreenControls(); });
    refreshKeyStatus();
    try {
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local') return;
        if (ch.bjAI) refreshKeyStatus();
        if (ch.bjRules) applyRules(ch.bjRules.newValue);   // same rules in every open tab
      });
    } catch (e) {}
  }

  function bindToggle(id, key) {
    const inp = shadow.getElementById(id); inp.checked = S[key];
    inp.addEventListener('change', () => { S[key] = inp.checked; saveRules(); rerenderAll(); });
  }
  function rerenderAll() {
    renderAdvisor();
    if (trainer.hand) { trainer.answered = false; renderTrainer(); }
    if (vis.engine === 'ai') renderAIResult();
  }
  function syncSplit() { if (shadow) shadow.querySelectorAll('.split-chk').forEach((c) => { c.checked = state.split; }); }
  // A different dealer upcard means a new round, so a ticked "after split" no longer applies.
  function seenDealer(d) {
    if (d && state.lastDealer && d !== state.lastDealer && state.split) { state.split = false; syncSplit(); }
    if (d) state.lastDealer = d;
  }
  function buildPicker(sel, onPick) {
    const box = shadow.querySelector(sel);
    [11, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach(v => { const b = el('button', 'card', label(v)); b.addEventListener('click', () => onPick(v)); box.appendChild(b); });
  }

  function renderAdvisor() {
    if (!built) return;
    shadow.querySelector('.dealer-show').textContent = state.dealer ? label(state.dealer) : '—';
    const pc = shadow.querySelector('.player-show'); pc.innerHTML = '';
    state.player.forEach(v => pc.appendChild(el('span', 'chip', label(v))));
    if (!state.player.length) pc.appendChild(el('span', 'muted', 'нажми свои карты'));
    const out = shadow.querySelector('.result'), sub = shadow.querySelector('.result-sub');
    seenDealer(state.dealer);
    const dec = advise(state.player, state.dealer, { split: state.split });
    if (!dec) { out.textContent = '—'; out.style.color = 'var(--ink)'; sub.textContent = state.dealer ? 'добавь свои карты' : 'укажи карту дилера'; return; }
    out.textContent = ru(dec.move); out.style.color = COLOR[dec.move] || 'var(--ink)';
    const hv = handValue(state.player); let line = (state.split ? 'после сплита · ' : '') + (hv.soft ? 'мягкие ' : '') + hv.total; if (dec.note) line += ' · ' + dec.note;
    sub.textContent = line;
  }

  // ------------------------------------------------------------- trainer
  function randCard() { const d = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10, 11]; return d[Math.floor(Math.random() * d.length)]; }
  function deal() { trainer.hand = { player: [randCard(), randCard()], dealer: randCard() }; trainer.answered = false; renderTrainer(); }
  function answer(m) {
    if (!trainer.hand || trainer.answered) return;
    const dec = advise(trainer.hand.player, trainer.hand.dealer);
    const correct = dec.move === M.BJ ? M.STAND : dec.move;
    trainer.answered = true; trainer.total++; if (m === correct) trainer.right++;
    renderTrainer(m, correct);
  }
  function renderTrainer(picked) {
    if (!built) return; const h = trainer.hand; if (!h) return;
    shadow.querySelector('.tr-dealer').textContent = label(h.dealer);
    const pc = shadow.querySelector('.tr-player'); pc.innerHTML = '';
    h.player.forEach(v => pc.appendChild(el('span', 'chip', label(v))));
    const hv = handValue(h.player); shadow.querySelector('.tr-total').textContent = (hv.soft ? 'мягкие ' : '') + hv.total;
    const isPair = h.player[0] === h.player[1];
    shadow.querySelector('[data-m="SPLIT"]').style.display = isPair ? '' : 'none';
    shadow.querySelector('[data-m="SURRENDER"]').style.display = S.surrender ? '' : 'none';
    const fb = shadow.querySelector('.tr-fb');
    if (trainer.answered) {
      const dec = advise(h.player, h.dealer); const right = dec.move === M.BJ ? M.STAND : dec.move; const ok = picked === right;
      fb.innerHTML = (ok ? '<b style="color:#2e9e5b">Верно</b>' : '<b style="color:#d23b3b">Мимо</b>') + ' — правильно: <b style="color:' + (COLOR[right] || '#fff') + '">' + ru(right) + '</b>';
      shadow.querySelector('.tr-next').style.display = '';
    } else { fb.textContent = 'Твой ход?'; shadow.querySelector('.tr-next').style.display = 'none'; }
    const acc = trainer.total ? Math.round(100 * trainer.right / trainer.total) : 0;
    shadow.querySelector('.tr-score').textContent = trainer.right + '/' + trainer.total + ' (' + acc + '%)';
  }

  // ------------------------------------------------------------- screen tab
  function buildScreenTab() {
    pcan = shadow.querySelector('.scr-canvas'); pctx = pcan.getContext('2d');
    shadow.querySelector('.scr-start').addEventListener('click', () => { if (vis.running) stopCapture(); else startCapture(); });
    shadow.querySelector('.scr-dealer').addEventListener('click', () => setMode('dealer'));
    shadow.querySelector('.scr-player').addEventListener('click', () => setMode('player'));
    shadow.querySelector('.scr-teach').addEventListener('click', () => setMode('teach'));
    shadow.querySelector('.scr-clear').addEventListener('click', () => { vis.slots = []; saveVision(); drawPreview(); setScreenStatus('Слоты очищены.'); });
    shadow.querySelector('.scr-clear-t').addEventListener('click', () => { vis.templates = []; saveVision(); renderScreenControls(); setScreenStatus('Шаблоны очищены.'); });

    const rk = shadow.querySelector('.scr-rank');
    [11, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v === 0 ? '— пусто —' : label(v); rk.appendChild(o); });
    rk.value = 11; rk.addEventListener('change', () => { vis.teachRank = parseInt(rk.value, 10); });

    const th = shadow.querySelector('.scr-thresh');
    th.value = vis.thresh;
    th.addEventListener('input', () => { vis.thresh = parseFloat(th.value); shadow.querySelector('.scr-thv').textContent = vis.thresh.toFixed(2); saveVision(); });

    // engine switch: Нейросеть / Шаблоны
    shadow.querySelectorAll('.eng').forEach((b) => b.addEventListener('click', () => {
      vis.engine = b.dataset.eng; saveVision(); aiSchedule(); renderScreenControls();
      if (vis.engine === 'ai') renderAIResult(); else if (vis.running && grabFrame()) recognise();
    }));
    // AI controls
    const dl = shadow.querySelector('#ai-models');
    AI_MODELS.forEach(([id, name]) => { const o = document.createElement('option'); o.value = id; o.label = name; dl.appendChild(o); });
    const mdl = shadow.querySelector('.ai-model');
    mdl.addEventListener('change', () => { ai.model = mdl.value.trim() || AI_MODELS[0][0]; mdl.value = ai.model; saveVision(); });
    shadow.querySelector('.ai-read').addEventListener('click', () => { refreshKeyStatus(); setTimeout(() => aiRead(true), 120); });
    const au = shadow.querySelector('.ai-auto');
    au.addEventListener('change', () => { ai.auto = au.checked; saveVision(); aiSchedule(); });
    const iv = shadow.querySelector('.ai-int');
    iv.addEventListener('change', () => { ai.interval = parseInt(iv.value, 10) || 3000; saveVision(); aiSchedule(); });
    shadow.querySelector('.ai-opt').addEventListener('click', () => {
      try { chrome.runtime.sendMessage({ type: 'open-options' }, () => { void chrome.runtime.lastError; }); } catch (e) { setScreenStatus('Перезагрузи вкладку: расширение обновилось.'); }
    });

    // pointer: draw slots / click to teach
    let start = null;
    pcan.addEventListener('pointerdown', (e) => {
      if (!frameCanvas.width) return;
      const r = pcan.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      if (vis.mode === 'dealer' || vis.mode === 'player') { start = { px, py }; draft = { x: px * pcan.width, y: py * pcan.height, w: 0, h: 0 }; }
      else if (vis.mode === 'teach') { teachAt(px, py); }
    });
    pcan.addEventListener('pointermove', (e) => {
      if (!start) return;
      const r = pcan.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      draft = { x: Math.min(start.px, px) * pcan.width, y: Math.min(start.py, py) * pcan.height, w: Math.abs(px - start.px) * pcan.width, h: Math.abs(py - start.py) * pcan.height };
      if (!vis.running) drawPreview();
    });
    pcan.addEventListener('pointerup', (e) => {
      if (!start) return;
      const r = pcan.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      const x = Math.min(start.px, px), y = Math.min(start.py, py), w = Math.abs(px - start.px), h = Math.abs(py - start.py);
      start = null; draft = null;
      if (w > 0.01 && h > 0.01) { vis.slots.push({ kind: vis.mode, x, y, w, h }); saveVision(); setScreenStatus('Слот добавлен (' + (vis.mode === 'dealer' ? 'дилер' : 'игрок') + '). Можно рисовать ещё.'); }
      setMode('idle'); if (!vis.running) drawPreview();
    });
  }
  function setMode(m) {
    vis.mode = m;
    const map = { dealer: '.scr-dealer', player: '.scr-player', teach: '.scr-teach' };
    shadow.querySelectorAll('.scr-dealer,.scr-player,.scr-teach').forEach(b => b.classList.remove('on'));
    if (map[m]) shadow.querySelector(map[m]).classList.add('on');
    if (m === 'dealer') setScreenStatus('Обведи карту дилера на превью.');
    else if (m === 'player') setScreenStatus('Обведи карту игрока (по одному слоту на позицию).');
    else if (m === 'teach') setScreenStatus('Выбери ранг и кликни по слоту, где сейчас видно эту карту.');
  }
  function teachAt(px, py) {
    if (!frameCanvas.width) { setScreenStatus('Нет кадра — запусти захват.'); return; }
    // find slot under the click
    const s = vis.slots.find(s => px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h);
    if (!s) { setScreenStatus('Клик не попал в слот. Сначала разметь слоты.'); return; }
    const v = vecOf(s);
    vis.templates.push({ rank: vis.teachRank, vec: v });
    saveVision(); renderScreenControls();
    setScreenStatus('Шаблон "' + label(vis.teachRank) + '" добавлен (всего ' + vis.templates.length + ').');
  }
  function setScreenStatus(t) { const s = shadow && shadow.querySelector('.scr-status'); if (s) s.textContent = t; }
  // push loaded settings into the inputs
  function syncScreenInputs() {
    if (!shadow) return;
    shadow.querySelector('.scr-thresh').value = vis.thresh;
    shadow.querySelector('.scr-thv').textContent = (+vis.thresh).toFixed(2);
    shadow.querySelector('.ai-model').value = ai.model;
    shadow.querySelector('.ai-auto').checked = ai.auto;
    const iv = shadow.querySelector('.ai-int'); iv.value = String(ai.interval);
    if (iv.value !== String(ai.interval)) { ai.interval = 3000; iv.value = '3000'; }
  }
  function renderScreenControls() {
    if (!shadow) return;
    const btn = shadow.querySelector('.scr-start');
    if (btn) { btn.textContent = vis.running ? '■ Стоп' : '▶ Захват экрана'; btn.classList.toggle('on', vis.running); }
    const isAI = vis.engine === 'ai';
    shadow.querySelectorAll('.eng').forEach((b) => b.classList.toggle('on', b.dataset.eng === vis.engine));
    shadow.querySelectorAll('.scr-tpl').forEach((n) => n.classList.toggle('hidden', isAI));
    shadow.querySelectorAll('.scr-ai').forEach((n) => n.classList.toggle('hidden', !isAI));
    const counts = {}; vis.templates.forEach(t => counts[t.rank] = (counts[t.rank] || 0) + 1);
    const taught = Object.keys(counts).filter(r => r !== '0').map(r => label(+r)).sort();
    const info = shadow.querySelector('.scr-taught');
    if (info) info.textContent = 'Слотов: ' + vis.slots.length + ' · шаблонов: ' + vis.templates.length + (taught.length ? ' · ранги: ' + taught.join(' ') : '');
    if (!vis.running) drawPreview();
  }

  function toggle() { if (!built) build(); visible = !visible; host.style.display = visible ? 'block' : 'none'; }
  chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'toggle') toggle(); });

  // ------------------------------------------------------------------ CSS/HTML
  const CSS = `
  :host{all:initial}
  *{box-sizing:border-box;font-family:'Segoe UI',system-ui,Arial,sans-serif}
  .panel{--bg:#0a4a30;--bg2:#0b5d3b;--ink:#f3f6f1;--gold:#d4af37;--line:rgba(255,255,255,.14);
    width:312px;background:var(--bg);color:var(--ink);border:1px solid var(--line);
    border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden;font-size:14px}
  .hdr{display:flex;align-items:center;gap:8px;padding:9px 10px;background:var(--bg2);border-bottom:1px solid var(--line);cursor:move;user-select:none}
  .hdr .ttl{font-weight:700;font-size:13px;flex:1}.hdr .ttl span{color:var(--gold)}
  .hbtn{cursor:pointer;background:transparent;border:0;color:var(--ink);font-size:15px;width:24px;height:24px;border-radius:6px;line-height:1}
  .hbtn:hover{background:rgba(255,255,255,.12)}
  .body{padding:10px;max-height:78vh;overflow-y:auto}.body.hidden{display:none}
  .sets{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:12px}
  .sets label{display:flex;align-items:center;gap:4px;cursor:pointer}
  .tabs{display:flex;gap:6px;margin-bottom:10px}
  .tab{flex:1;cursor:pointer;padding:6px 4px;border:1px solid var(--line);background:transparent;color:var(--ink);border-radius:8px;font-weight:600;font-size:13px}
  .tab.on{background:var(--gold);color:#1a1200;border-color:var(--gold)}
  .hidden{display:none}
  .lab{font-size:11px;text-transform:uppercase;letter-spacing:.6px;opacity:.7;margin:6px 0 4px}
  .pick{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}
  .card{cursor:pointer;padding:7px 0;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--ink);border-radius:6px;font-weight:700;font-size:13px}
  .card:hover{background:var(--gold);color:#1a1200}
  .row{display:flex;align-items:center;gap:8px;margin:4px 0;flex-wrap:wrap}
  .show{min-height:26px;display:flex;flex-wrap:wrap;gap:4px;align-items:center}
  .dealer-show{font-weight:800;font-size:18px;color:var(--gold)}
  .chip{display:inline-block;min-width:24px;text-align:center;padding:3px 6px;border-radius:6px;background:#fff;color:#111;font-weight:800;font-size:13px}
  .muted{opacity:.5;font-size:12px}
  .mini{cursor:pointer;font-size:11px;padding:4px 8px;border:1px solid var(--line);background:transparent;color:var(--ink);border-radius:6px;min-height:28px}
  .mini:hover{background:rgba(255,255,255,.1)}.mini.on{background:var(--gold);color:#1a1200;border-color:var(--gold)}
  .result-box{margin-top:10px;padding:12px;border-radius:10px;background:rgba(0,0,0,.25);text-align:center}
  .result,.scr-result{font-size:26px;font-weight:900}
  .result-sub,.scr-sub{font-size:12px;opacity:.75;margin-top:2px}
  .foot{font-size:10.5px;opacity:.6;margin-top:9px;line-height:1.4;border-top:1px solid var(--line);padding-top:7px}
  .tr-table{text-align:center;padding:10px;background:rgba(0,0,0,.22);border-radius:10px;margin-bottom:10px}
  .tr-dealer{font-size:22px;font-weight:900;color:var(--gold)}.tr-player{justify-content:center;margin-top:6px}.tr-total{font-size:12px;opacity:.75;margin-top:3px}
  .tr-acts{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
  .tr-act{cursor:pointer;padding:9px;border:1px solid var(--line);background:rgba(255,255,255,.05);color:var(--ink);border-radius:8px;font-weight:700}
  .tr-act:hover{background:rgba(255,255,255,.14)}
  .tr-fb{text-align:center;margin:9px 0;min-height:18px;font-size:13px}
  .tr-next{width:100%;cursor:pointer;padding:9px;border:0;background:var(--gold);color:#1a1200;border-radius:8px;font-weight:800}
  .tr-score{text-align:center;font-size:12px;opacity:.8;margin-top:8px}
  .scr-canvas{width:100%;background:#061f14;border:1px solid var(--line);border-radius:8px;display:block;min-height:120px;touch-action:none;cursor:crosshair}
  .scr-start{width:100%;cursor:pointer;padding:9px;border:0;background:var(--gold);color:#1a1200;border-radius:8px;font-weight:800;margin-bottom:8px}
  .scr-start.on{background:#d23b3b;color:#fff}
  .scr-rank{background:rgba(255,255,255,.06);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:4px;min-height:28px}
  .scr-status{font-size:11.5px;opacity:.85;margin:7px 0;min-height:16px}
  .scr-taught{font-size:11px;opacity:.7;margin-bottom:6px}
  input[type=range]{flex:1}
  .engs{display:flex;gap:6px;margin-bottom:8px}
  .eng{flex:1;cursor:pointer;padding:5px 4px;border:1px solid var(--line);background:transparent;color:var(--ink);border-radius:8px;font-weight:600;font-size:12px}
  .eng.on{background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.4)}
  .scr-ai{margin-top:6px}
  .ai-key{font-size:12px;flex:1}
  .ai-model{flex:1;min-width:0;background:rgba(255,255,255,.06);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:5px;font-size:12px}
  .ai-read{width:100%;cursor:pointer;padding:9px;border:0;background:#2f7de0;color:#fff;border-radius:8px;font-weight:800;margin:6px 0 2px}
  .ai-int{background:rgba(255,255,255,.06);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:4px;min-height:28px}
  .ai-int option,.scr-rank option{background:#0a4a30}
  .chk{display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer}
  `;

  const TEMPLATE = `
  <div class="hdr"><div class="ttl">♠ Blackjack <span>Coach</span></div>
    <button class="hbtn collapse" title="Свернуть">▾</button><button class="hbtn close" title="Закрыть">✕</button></div>
  <div class="body">
    <div class="sets">
      <label><input type="checkbox" id="t-h17"> дилер берёт soft 17</label>
      <label><input type="checkbox" id="t-sur"> surrender</label>
      <label><input type="checkbox" id="t-das"> DAS</label>
    </div>
    <div class="tabs">
      <button class="tab on" data-tab="advisor">Советчик</button>
      <button class="tab" data-tab="trainer">Тренажёр</button>
      <button class="tab" data-tab="screen">Экран</button>
    </div>

    <div class="view-advisor">
      <div class="lab">Карта дилера</div><div class="pick dealer-pick"></div>
      <div class="row"><div class="show dealer-show">—</div><button class="mini d-clear">сброс</button></div>
      <div class="lab">Твои карты</div><div class="pick player-pick"></div>
      <div class="row"><div class="show player-show"></div></div>
      <div class="row"><button class="mini p-undo">← убрать</button><button class="mini p-clear">очистить</button>
        <label class="chk" title="Отметь, когда считаешь руку, получившуюся после сплита. Снимется сам, когда сменится карта дилера."><input type="checkbox" class="split-chk"> после сплита</label></div>
      <div class="result-box"><div class="result">—</div><div class="result-sub">укажи карту дилера</div></div>
      <div class="foot">Базовая стратегия, 4–8 колод. Минимизирует перевес казино (~0,5%), но не делает блэкджек выигрышной игрой: даже идеальная игра выигрывает ~43% раздач.</div>
    </div>

    <div class="view-trainer hidden">
      <div class="tr-table"><div class="lab">Дилер</div><div class="tr-dealer">—</div>
        <div class="lab" style="margin-top:8px">Ты</div><div class="show tr-player"></div><div class="tr-total"></div></div>
      <div class="tr-acts">
        <button class="tr-act" data-m="HIT">Брать</button><button class="tr-act" data-m="STAND">Стоп</button>
        <button class="tr-act" data-m="DOUBLE">Удвоить</button><button class="tr-act" data-m="SPLIT">Сплит</button>
        <button class="tr-act" data-m="SURRENDER">Сдаться</button></div>
      <div class="tr-fb">Твой ход?</div>
      <button class="tr-next" style="display:none">Следующая раздача →</button>
      <div class="tr-score">0/0 (0%)</div>
    </div>

    <div class="view-screen hidden">
      <div class="engs"><button class="eng on" data-eng="ai">Нейросеть</button><button class="eng" data-eng="templates">Шаблоны</button></div>
      <button class="scr-start">▶ Захват экрана</button>
      <canvas class="scr-canvas"></canvas>

      <div class="scr-ai">
        <div class="row"><span class="ai-key">…</span><button class="mini ai-opt">Ключ OpenRouter…</button></div>
        <div class="row"><span class="lab" style="margin:0">модель</span><input class="ai-model" list="ai-models" spellcheck="false"><datalist id="ai-models"></datalist></div>
        <button class="ai-read">👁 Прочитать ход</button>
        <div class="row">
          <label class="chk"><input type="checkbox" class="ai-auto"> авто каждые</label>
          <select class="ai-int"><option value="2000">2 с</option><option value="3000">3 с</option><option value="5000">5 с</option><option value="10000">10 с</option></select>
        </div>
      </div>

      <div class="scr-tpl hidden">
        <div class="scr-taught"></div>
        <div class="row">
          <button class="mini scr-dealer">+ слот дилера</button>
          <button class="mini scr-player">+ слот игрока</button>
          <button class="mini scr-clear">× слоты</button>
        </div>
        <div class="row">
          <button class="mini scr-teach">обучить ранг</button>
          <select class="scr-rank"></select>
          <button class="mini scr-clear-t">× шаблоны</button>
        </div>
        <div class="row"><span class="lab" style="margin:0">порог</span><input type="range" class="scr-thresh" min="0.3" max="2" step="0.05"><span class="scr-thv">0.90</span></div>
      </div>

      <div class="row"><label class="chk" title="Отметь, когда считаешь руку, получившуюся после сплита. Снимется сам, когда сменится карта дилера."><input type="checkbox" class="split-chk"> рука после сплита</label></div>
      <div class="result-box"><div class="scr-result">—</div><div class="scr-sub">запусти захват экрана</div></div>
      <div class="scr-status"></div>
      <div class="foot scr-ai">Нейросеть: 1) «Ключ OpenRouter…» → вставь свой ключ (хранится только в браузере). 2) Захват экрана → выбери вкладку со столом. 3) «Прочитать ход» или авто. Модель только считывает карты, ход считает локальный движок. Цена — доли цента за кадр; в авто одинаковые кадры не отправляются. Модель может ошибиться — сверяй с экраном.</div>
      <div class="foot scr-tpl hidden">Шаблоны (без сети и денег): 1) Захват экрана → выбери вкладку. 2) «+ слот дилера/игрока» → обведи, где лежат карты. 3) «обучить ранг»: выбери ранг и кликни слот, где он сейчас виден — повтори для всех рангов. Распознаёт только то, чему обучишь.</div>
      <div class="foot">Во многих казино внешний софт запрещён правилами — твой риск.</div>
    </div>
  </div>`;
})();
