import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../config.js';

const faces = [['Sofia', '1 1000', 'sofia.woff2'], ['SofiaX', '900', 'sofia-x.woff2']] as const;

const base = `
:root { color-scheme:light dark; --ink:#121212; --bg:#FFF3E0; --text:#141414; --bad:#FF6A45; --blk:#FF9FDC; --ok:#B9F24D; --wait:#FFD935 }
@media (prefers-color-scheme:dark) { :root { --bg:#141414; --text:#F4FF8A; --bad:#FF7B4A; --blk:#FFB3D1; --ok:#5FE0A0; --wait:#FFB52E } }
* { box-sizing:border-box }
body { margin:0; background:var(--bg); color:var(--text); font:500 18px/1.4 Sofia,system-ui,sans-serif; overflow-wrap:anywhere }
h1,h2,.big { font-family:SofiaX,'Roboto Condensed','Arial Narrow',sans-serif; font-weight:900; line-height:.85; margin:0 }
.top { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 24px; min-height:64px; margin:0; padding:10px 32px; border-bottom:4px solid var(--text); font-weight:700 }
.say { padding:30px 32px; border-bottom:4px solid var(--text) }
.say h1 { font-size:clamp(60px,12vw,184px); line-height:.82; text-wrap:balance }
.say p { margin:0 0 14px; font-weight:800 }
.bad { --f:var(--bad) } .blk { --f:var(--blk) } .ok { --f:var(--ok) } .wait { --f:var(--wait) }
:focus-visible { outline:3px solid var(--text); outline-offset:3px }
@media (max-width:700px) { .top,.say { padding-inline:20px } }
@media (prefers-reduced-motion:reduce) { * { transition:none!important } }`;

/** Inline fonts keep the report and dashboard single offline files. */
export function theme(root: string = ROOT): string {
  const fonts = faces.map(([family, weight, file]) => {
    const data = readFileSync(resolve(root, 'src/report/fonts', file)).toString('base64');
    return `@font-face { font-family:${family}; font-weight:${weight}; src:url(data:font/woff2;base64,${data}) format('woff2') }`;
  });
  return `${fonts.join('\n')}${base}`;
}
