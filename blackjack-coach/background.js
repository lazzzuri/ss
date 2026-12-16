// Toggles the panel: click the toolbar icon or press Alt+B.
function send(tabId) {
  chrome.tabs.sendMessage(tabId, { type: 'toggle' }, () => { void chrome.runtime.lastError; });
}

chrome.action.onClicked.addListener((tab) => { if (tab && tab.id != null) send(tab.id); });

chrome.commands.onCommand.addListener((cmd) => {
  if (cmd !== 'toggle-panel') return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0] && tabs[0].id != null) send(tabs[0].id);
  });
});

// ---- Vision LLM relay (OpenRouter) ----
// The API key lives only in chrome.storage.local (set on the extension's own
// options page) and is read here, in the service worker. The content script on
// the casino page never sees it: it sends a frame, gets back the cards.
// The model only READS the cards and returns JSON; the move is computed locally
// by the verified strategy engine in content.js.
const DEFAULT_MODEL = 'qwen/qwen3.7-flash';
const VISION_PROMPT =
  'This is a screenshot of a blackjack game. Identify the PLAYER cards (the hand ' +
  'being played, usually at the bottom) and the DEALER face-up card (usually at the ' +
  'top). Reply with ONLY compact JSON, no prose, no code fences: ' +
  '{"player":[<ranks>],"dealer":<rank or null>}. Ranks are numbers: 2-9 as-is, ' +
  '10/J/Q/K = 10, Ace = 11. Omit any face-down/hole card. If no blackjack table ' +
  'or no cards are visible, reply {"player":[],"dealer":null}.';

// "A" / "K" / "10" / 11 ... -> 2..11, anything else -> null
function normRank(r) {
  if (r == null) return null;
  const s = String(r).trim().toUpperCase();
  if (s === 'A' || s === 'ACE' || s === '1' || s === '11') return 11;
  if (s === 'K' || s === 'Q' || s === 'J' || s === 'KING' || s === 'QUEEN' || s === 'JACK' || s === 'T' || s === '10') return 10;
  const n = parseInt(s, 10);
  return n >= 2 && n <= 9 && String(n) === s ? n : null;
}

// Pull {"player":[...],"dealer":...} out of the model's text.
function parseCards(txt) {
  const m = String(txt || '').match(/\{[\s\S]*\}/);
  if (!m) return { error: 'Модель не вернула JSON: ' + String(txt || '').slice(0, 120) };
  let o; try { o = JSON.parse(m[0]); } catch (e) { return { error: 'Плохой JSON от модели: ' + m[0].slice(0, 120) }; }
  const player = (Array.isArray(o.player) ? o.player : []).map(normRank).filter((x) => x != null);
  return { player, dealer: normRank(o.dealer) };
}

function getAI() {
  return new Promise((res) => chrome.storage.local.get('bjAI', (r) => res((r && r.bjAI) || {})));
}

async function callVision(msg) {
  const cfg = await getAI();
  if (!cfg.key) return { error: 'Нет API-ключа — открой «Ключ OpenRouter…» в панели.' };
  if (!msg.dataUrl || !/^data:image\//.test(msg.dataUrl)) return { error: 'Нет кадра' };
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + cfg.key,
        'X-Title': 'Blackjack Coach'
      },
      body: JSON.stringify({
        model: msg.model || DEFAULT_MODEL,
        temperature: 0,
        max_tokens: 400,
        reasoning: { enabled: false },
        usage: { include: true },
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: VISION_PROMPT },
            { type: 'image_url', image_url: { url: msg.dataUrl } }
          ]
        }]
      })
    });
    if (!resp.ok) {
      const t = await resp.text().catch(() => '');
      let why = t;
      try { const e = JSON.parse(t); why = (e.error && e.error.message) || t; } catch (e) {}
      return { error: 'HTTP ' + resp.status + (why ? ' ' + String(why).slice(0, 160) : '') };
    }
    const j = await resp.json();
    const txt = (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const out = parseCards(txt);
    if (j && j.usage && typeof j.usage.cost === 'number') out.cost = j.usage.cost;
    return out;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

// Validate a key without spending credits (GET /key is free).
async function checkKey(key) {
  if (!key) return { ok: false, error: 'Пустой ключ' };
  try {
    const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { 'Authorization': 'Bearer ' + key } });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
    const j = await r.json();
    const d = (j && j.data) || {};
    return { ok: true, usage: d.usage, limit: d.limit, free: d.is_free_tier };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (!msg) return;
  if (msg.type === 'llm') { callVision(msg).then(sendResponse); return true; }
  if (msg.type === 'ai-status') { getAI().then((c) => sendResponse({ hasKey: !!c.key })); return true; }
  if (msg.type === 'check-key') { checkKey(msg.key).then(sendResponse); return true; }
  if (msg.type === 'open-options') { chrome.runtime.openOptionsPage(); }
});

// exported for node tests only
if (typeof module !== 'undefined') module.exports = { normRank, parseCards };
