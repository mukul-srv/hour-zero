// Preserve links into First Light without running the scanner on the home page.
function openBookmark() {
  if (['#scanner', '#scan-input', '#evidence', '#verdict', '#queue', '#component'].includes(location.hash)) {
    location.replace('./dashboard.html' + location.search + location.hash);
  }
}
openBookmark();
window.addEventListener('hashchange', openBookmark);
