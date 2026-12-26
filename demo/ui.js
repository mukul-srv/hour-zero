// Theme and page behaviour. Runs in <head> so the remembered theme applies before first paint.
(() => {
  const root = document.documentElement;
  let theme = 'light';
  try {
    if (localStorage.getItem('hz-theme') === 'citrus') theme = 'citrus';
  } catch { /* storage can be blocked for local files */ }
  root.dataset.theme = theme;
  try {
    // The entrance plays once per tab, not on every reload.
    const seen = 'hz-seen:' + location.pathname;
    if (sessionStorage.getItem(seen)) root.classList.add('seen');
    sessionStorage.setItem(seen, '1');
  } catch { /* the entrance just plays again */ }

  // A link into a closed fold opens it first.
  const openAround = () => {
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (!target) return;
    for (let node = target; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
    target.scrollIntoView();
  };
  let closed = [];
  addEventListener('beforeprint', () => {
    closed = [...document.querySelectorAll('details:not([open])')];
    for (const fold of closed) fold.open = true;
  });
  addEventListener('afterprint', () => { for (const fold of closed) fold.open = false; });
  addEventListener('hashchange', openAround);
  // iOS applies :active only when a touch listener exists.
  addEventListener('touchstart', () => {}, { passive: true });

  addEventListener('DOMContentLoaded', () => {
    openAround();
    const button = document.querySelector('.theme');
    if (!button) return;
    const show = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'citrus'));
    show();
    button.hidden = false;
    button.addEventListener('click', () => {
      const next = root.dataset.theme === 'citrus' ? 'light' : 'citrus';
      const apply = () => { root.dataset.theme = next; show(); };
      try { localStorage.setItem('hz-theme', next); } catch { /* not remembered */ }
      if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
      root.classList.add('wiping');
      const done = () => root.classList.remove('wiping');
      document.startViewTransition(apply).finished.then(done, done);
    });
  });
})();
