// Same load signals as the packaged editor. Its startup callback exposes the local graph
// for native selections and transient highlights, which the JSON embed protocol cannot set.
document.documentElement.classList.add('nivik-drawio');
document.documentElement.dataset.theme = new URLSearchParams(location.search).get('dark') === '1' ? 'dark' : 'light';
const workspaceStyles = document.createElement('link');
workspaceStyles.rel = 'stylesheet';
workspaceStyles.href = '/drawio-workspace.css';
document.head.appendChild(workspaceStyles);

// Minimal creates each side window lazily. Set its native coordinates only at
// creation so closing and reopening a dragged window keeps the user's position.
function placeSideWindows(ui) {
  const pending = new Set(['sidebarWindow', 'formatWindow']);
  const observer = new MutationObserver(place);
  function place() {
    for (const name of pending) {
      const panel = ui[name]?.window;
      if (!panel) continue;
      const top = ui.diagramContainer.getBoundingClientRect().top + 8;
      const available = document.documentElement.clientHeight - top - 8;
      if (panel.div.offsetHeight > available) {
        panel.setSize(panel.table.offsetWidth, available - 2);
      }
      panel.setLocation(panel.getX(), top);
      pending.delete(name);
    }
    if (!pending.size) observer.disconnect();
  }
  observer.observe(document.body, { childList: true });
  place();
}

window.checkAllLoaded = function () {
  if (window.mxScriptsLoaded && window.mxWinLoaded) {
    // Pixel wheel events also come from touchpads. Pan by default; draw.io
    // still handles pinch/Ctrl+wheel and restores an explicit wheel preference.
    window.Graph.zoomWheel = false;
    window.App.main(function (ui) {
      window.nivikDrawio = ui;
      placeSideWindows(ui);
    });
  }
};
window.addEventListener('load', function () {
  window.mxWinLoaded = true;
  window.checkAllLoaded();
});
