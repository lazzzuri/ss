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
