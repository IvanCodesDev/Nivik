// Same load signals as the packaged editor. Its startup callback exposes the local graph
// for native selections and transient highlights, which the JSON embed protocol cannot set.
window.checkAllLoaded = function () {
  if (window.mxScriptsLoaded && window.mxWinLoaded) {
    window.App.main(function (ui) {
      window.nivikDrawio = ui;
    });
  }
};
window.addEventListener('load', function () {
  window.mxWinLoaded = true;
  window.checkAllLoaded();
});
