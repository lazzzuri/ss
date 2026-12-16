// Options page: the only place the OpenRouter key is typed or stored.
const $ = (id) => document.getElementById(id);
function status(t, cls) { const s = $('st'); s.textContent = t; s.className = 'st ' + (cls || ''); }

chrome.storage.local.get('bjAI', (r) => {
  const c = (r && r.bjAI) || {};
  if (c.key) { $('key').placeholder = 'ключ сохранён (…' + c.key.slice(-4) + ')'; status('Ключ сохранён.', 'ok'); }
  else status('Ключ не задан.');
});

$('save').addEventListener('click', () => {
  const key = $('key').value.trim();
  if (!key) { status('Вставь ключ в поле.', 'bad'); return; }
  chrome.storage.local.get('bjAI', (r) => {
    const c = (r && r.bjAI) || {};
    c.key = key;
    chrome.storage.local.set({ bjAI: c }, () => {
      $('key').value = ''; $('key').placeholder = 'ключ сохранён (…' + key.slice(-4) + ')';
      status('Сохранено. Проверяю…', 'ok');
      check(key);
    });
  });
});

function check(key) {
  chrome.runtime.sendMessage({ type: 'check-key', key }, (res) => {
    void chrome.runtime.lastError;
    if (!res) { status('Нет ответа от фонового воркера.', 'bad'); return; }
    if (!res.ok) { status('Ключ не принят: ' + res.error, 'bad'); return; }
    const used = typeof res.usage === 'number' ? ' · потрачено $' + res.usage.toFixed(4) : '';
    const lim = res.limit == null ? '' : ' · лимит $' + res.limit;
    status('Ключ рабочий' + used + lim + (res.free ? ' · бесплатный тариф' : '') + '.', 'ok');
  });
}

$('check').addEventListener('click', () => {
  const typed = $('key').value.trim();
  if (typed) { check(typed); return; }
  chrome.storage.local.get('bjAI', (r) => {
    const c = (r && r.bjAI) || {};
    if (!c.key) { status('Ключ не задан.', 'bad'); return; }
    check(c.key);
  });
});

$('del').addEventListener('click', () => {
  chrome.storage.local.get('bjAI', (r) => {
    const c = (r && r.bjAI) || {};
    delete c.key;
    chrome.storage.local.set({ bjAI: c }, () => { $('key').value = ''; $('key').placeholder = 'sk-or-v1-…'; status('Ключ удалён.'); });
  });
});
