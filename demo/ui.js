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
    let turns = 0;
    const toggle = () => {
      // The choice is kept here: the page only changes inside the transition callback.
      theme = theme === 'citrus' ? 'light' : 'citrus';
      const apply = () => { root.dataset.theme = theme; show(); };
      try { localStorage.setItem('hz-theme', theme); } catch { /* not remembered */ }
      if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
      root.classList.add('wiping');
      const turn = ++turns;
      const done = () => { if (turn === turns) root.classList.remove('wiping'); };
      const transition = document.startViewTransition(apply);
      // A newer transition skips this one, which rejects ready.
      transition.ready?.catch(() => {});
      transition.finished.then(done, done);
    };
    button.addEventListener('click', toggle);
    // While a transition runs the browser sends clicks to the root, not to the button.
    root.addEventListener('click', (event) => {
      if (event.target !== root) return;
      const { left, right, top, bottom } = button.getBoundingClientRect();
      if (right > left && event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) toggle();
    });
  });
})();
