// The button next to the address opens Claude's panel; so does a right-click on selected words.
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true});
chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({id: 'ask', title: 'Ask Claude about this', contexts: ['selection']});
});
chrome.contextMenus.onClicked.addListener((_info, tab) => {
    if (tab?.windowId >= 0) chrome.sidePanel.open({windowId: tab.windowId});
});
// the first window opens before our start page is there: that tab gets it now
chrome.tabs.query({}).then(tabs => {
    for (const tab of tabs) if (/^chrome:\/\/(newtab|new-tab-page)/.test(tab.pendingUrl || tab.url)) chrome.tabs.update(tab.id, {url: 'chrome://newtab/'});
});
