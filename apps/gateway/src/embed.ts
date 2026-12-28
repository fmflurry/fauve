import type { ServerResponse } from 'node:http';

const youtubeIdPattern = /^[A-Za-z0-9_-]{11}$/;

const page = (body: string, style: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fauve</title><style>${style}</style></head><body>${body}</body></html>`;

export function sendYoutubeEmbed(res: ServerResponse, id: string, startParam: string | null): void {
  if (!youtubeIdPattern.test(id)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const start = Number(startParam ?? '0');
  const params = new URLSearchParams({ autoplay: '1', playsinline: '1', rel: '0' });
  if (Number.isInteger(start) && start > 0 && start <= 86_400) {
    params.set('start', String(start));
  }
  const body = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?${params.toString()}" title="YouTube video player" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'",
  });
  res.end(
    page(
      body,
      'html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}',
    ),
  );
}

const runner = `(() => {
  let started = false;
  const report = () => parent.postMessage({ fauveAppHeight: Math.ceil(document.getElementById('app').getBoundingClientRect().height) }, '*');
  addEventListener('message', (event) => {
    const data = event.data;
    if (started || event.source !== parent || !data || typeof data.fauveApp !== 'string') return;
    started = true;
    const vars = data.theme && typeof data.theme === 'object' ? data.theme : {};
    for (const [name, value] of Object.entries(vars)) {
      if (/^--fauve-[a-z-]+$/.test(name) && typeof value === 'string') {
        document.documentElement.style.setProperty(name, value);
      }
    }
    const root = document.getElementById('app');
    root.innerHTML = data.fauveApp;
    for (const old of root.querySelectorAll('script')) {
      const script = document.createElement('script');
      script.textContent = old.textContent;
      old.replaceWith(script);
    }
    new ResizeObserver(report).observe(root);
    report();
  });
  parent.postMessage({ fauveAppReady: true }, '*');
})();`;

export const appRunnerPolicy =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";

export function sendAppRunner(res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': appRunnerPolicy,
  });
  res.end(
    page(
      `<div id="app"></div><script>${runner}</script>`,
      ':root{color-scheme:dark;--fauve-bg:#1f1f23;--fauve-panel:#28282d;--fauve-text:#ececee;--fauve-muted:#9b9aa3;--fauve-accent:#ff9a3c;--fauve-on-accent:#1b1208;--fauve-border:rgba(255,255,255,.08)}html,body{margin:0;background:transparent;color:var(--fauve-text);font:15px/1.45 system-ui,sans-serif}#app{display:flow-root;padding:12px}*{box-sizing:border-box}button{font:inherit;color:inherit;background:var(--fauve-panel);border:1px solid var(--fauve-border);border-radius:8px;padding:.4rem .8rem;cursor:pointer}input,select,textarea{font:inherit;color:inherit;background:var(--fauve-bg);border:1px solid var(--fauve-border);border-radius:6px;padding:.3rem .5rem}',
    ),
  );
}
