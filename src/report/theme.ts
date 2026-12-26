import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../config.js';

const faces = [['Sofia', '1 1000', 'sofia.woff2'], ['SofiaX', '900', 'sofia-x.woff2']] as const;

export const fontNotice = '<!-- Embedded fonts: Sofia Sans and Sofia Sans Extra Condensed. Copyright 2019 The Sofia Sans Project Authors. SIL Open Font License 1.1 (scripts.sil.org/OFL). -->';

export const brand = `<span class="brand big"><svg aria-hidden="true" width="42" height="32" viewBox="0 0 42 32" fill="none" stroke="currentColor" stroke-width="3">
    <path d="M2 22h38M8 27h26M15 31h12M10 22a11 11 0 0 1 22 0M21 1v6M7 7l4 4m24-4-4 4"/></svg>Hour Zero</span>`;

export const themeButton = '<button class="theme" type="button" aria-pressed="false" aria-label="Dark theme" title="Dark theme" hidden><i aria-hidden="true"></i><span aria-hidden="true">Dark</span></button>';

export function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Readable UTC on screen; the exact value stays in datetime and title.
export function when(value: string, extra = ''): string {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return escape(value);
  const shown = `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return `<time datetime="${escape(value)}" title="${escape(value)}"${extra}>${shown}</time>`;
}

// Browsers hash inline sources after turning CRLF into LF.
const source = (root: string, file: string): string => readFileSync(resolve(root, 'src/report', file), 'utf8').replaceAll('\r\n', '\n');
export const uiScript = (root: string = ROOT): string => source(root, 'ui.js');

const base = `
* { box-sizing:border-box }
body { margin:0; background:var(--bg); color:var(--text); font:500 18px/1.4 Sofia,system-ui,sans-serif; overflow-wrap:anywhere }
h1,h2,.big { font-family:SofiaX,'Roboto Condensed','Arial Narrow',sans-serif; font-weight:900; line-height:.85; margin:0 }
.say { padding:30px 32px; border-bottom:4px solid var(--text) }
.say h1 { font-size:clamp(60px,12vw,184px); line-height:.82; text-wrap:balance }
.say p { margin:0 0 14px; font-weight:800 }
.brand { display:flex; align-items:center; gap:10px; font-size:38px }
.late { display:inline-block; padding:2px 8px; background:var(--text); color:var(--bg) }
.bad { --f:var(--bad) } .blk { --f:var(--blk) } .ok { --f:var(--ok) } .wait { --f:var(--wait) }
:focus-visible { outline:3px solid var(--text); outline-offset:3px }
@media (max-width:700px) { .say { padding-inline:20px } }
@media (prefers-reduced-motion:reduce) { * { transition:none!important } }`;

/** Inline fonts keep the report and dashboard single offline files. */
export function theme(root: string = ROOT): string {
  const fonts = faces.map(([family, weight, file]) => {
    const data = readFileSync(resolve(root, 'src/report/fonts', file)).toString('base64');
    return `@font-face { font-family:${family}; font-weight:${weight}; src:url(data:font/woff2;base64,${data}) format('woff2') }`;
  });
  return `${fonts.join('\n')}\n${source(root, 'ui.css')}${base}`;
}
