// Composes Chrome Web Store marketing screenshots and promotional tiles from
// raw UI captures (store-listing/source/raw) over curated backdrops
// (store-listing/source/bg) using headless Chrome CDP and ImageMagick.
//
// Output: store-listing/assets/{screenshots,promo} (24-bit PNG, no alpha).
// Usage: node scripts/store-compose.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findImageMagick, launchChrome, openPage } from './store-fixture.mjs';

const SRC = path.resolve('store-listing/source');
const OUT = path.resolve('store-listing/assets');
const ICON_WHITE = path.resolve('src/assets/icons/icon-white-128.png');
fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'promo'), { recursive: true });

const MAGICK = findImageMagick();
const fileUrl = p => `file://${p}`;
const srcUrl = rel => fileUrl(path.join(SRC, rel));

const FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

const baseHtml = (w, h, inner) => `<!doctype html>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: ${w}px;
    height: ${h}px;
    overflow: hidden;
    position: relative;
    font-family: ${FONT};
    -webkit-font-smoothing: antialiased;
  }
  .bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
  }
  .bg::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      95deg,
      rgba(9, 12, 32, 0.56) 0%,
      rgba(9, 12, 32, 0.24) 48%,
      rgba(9, 12, 32, 0.04) 78%
    );
  }
  .light-theme .bg::after {
    background: linear-gradient(
      180deg,
      rgba(248, 250, 252, 0.62) 0%,
      rgba(248, 250, 252, 0.12) 34%,
      rgba(248, 250, 252, 0) 60%
    );
  }
  .t {
    position: absolute;
    z-index: 2;
    color: #f8fafc;
    text-shadow: 0 2px 26px rgba(6, 10, 34, 0.55);
  }
  .light-theme .t {
    color: #0f172a;
    text-shadow: none;
  }
  h1 {
    font-size: 56px;
    line-height: 1.06;
    font-weight: 800;
    letter-spacing: -1.8px;
  }
  p {
    font-size: 23px;
    line-height: 1.4;
    font-weight: 500;
    margin-top: 20px;
    color: rgba(226, 232, 240, 0.94);
    text-shadow: 0 1px 16px rgba(6, 10, 34, 0.5);
  }
  .light-theme p {
    color: #334155;
    text-shadow: none;
  }
  .win {
    position: absolute;
    z-index: 3;
    border-radius: 16px;
    overflow: hidden;
    box-shadow:
      0 36px 86px -18px rgba(4, 7, 26, 0.72),
      0 0 0 1px rgba(255, 255, 255, 0.22);
  }
  .light-theme .win {
    border-radius: 14px;
    box-shadow:
      0 30px 72px -18px rgba(15, 23, 42, 0.24),
      0 0 0 1px rgba(15, 23, 42, 0.12);
  }
  .win img {
    display: block;
    width: 100%;
    height: 100%;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    margin-bottom: 18px;
    color: #7dd3fc;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(125, 211, 252, 0.28);
  }
</style>
${inner}`;

// 5 Chrome Web Store screenshots (1280x800, 24-bit PNG)
const SHOTS = [
  {
    name: '01-popup',
    bg: 'hero',
    raw: 'popup-light',
    kind: 'popup',
    badge: 'Manifest V3 Native',
    headline: ['Modify HTTP headers', 'in one click'],
    subtitle:
      'Add, override, or remove request & response headers natively via Declarative Net Request.',
    light: false,
  },
  {
    name: '02-templates',
    bg: 'hero',
    raw: 'popup-templates-dark',
    kind: 'popup',
    badge: 'Developer Presets',
    headline: ['Start fast with', 'built-in presets'],
    subtitle:
      'Apply CORS, Bearer Auth, or custom User-Agent rules straight from the popup.',
    light: false,
  },
  {
    name: '03-rules-dashboard',
    bg: 'light',
    raw: 'options-rules-light',
    kind: 'page',
    headline: ['Organize rules', 'across profiles'],
    subtitle:
      'Switch cleanly between Dev, Staging, and QA header sets without conflicts.',
    light: true,
  },
  {
    name: '04-dark-mode',
    bg: 'hero',
    raw: 'popup-dark',
    kind: 'popup',
    badge: 'Private by Design',
    headline: ['Zero telemetry,', '100% open source'],
    subtitle:
      'No accounts, no ads, no cloud sync—every rule stays local in your browser.',
    light: false,
  },
  {
    name: '05-variables',
    bg: 'light',
    raw: 'options-variables-light',
    kind: 'page',
    headline: ['Dynamic variables', '& ModHeader import'],
    subtitle:
      'Reuse tokens across rules and migrate existing ModHeader profiles in seconds.',
    light: true,
  },
];

function buildShotHtml(shot) {
  const isPopup = shot.kind === 'popup';
  const win = isPopup
    ? `<div class="win" style="left:726px;top:64px;width:461px;height:672px"><img src="${srcUrl(`raw/${shot.raw}.png`)}"></div>`
    : `<div class="win" style="left:110px;top:204px;width:1060px;height:552px"><img style="object-fit:cover;object-position:top" src="${srcUrl(`raw/${shot.raw}.png`)}"></div>`;

  const badge =
    isPopup && shot.badge ? `<div class="badge">${shot.badge}</div>` : '';

  const text = isPopup
    ? `<div class="t" style="left:76px;top:128px;width:584px">${badge}<h1>${shot.headline[0]}<br>${shot.headline[1]}</h1><p>${shot.subtitle}</p></div>`
    : `<div class="t" style="left:110px;top:46px;width:1060px"><h1 style="font-size:48px">${shot.headline[0]} ${shot.headline[1]}</h1><p style="margin-top:10px;font-size:21px">${shot.subtitle}</p></div>`;

  return baseHtml(
    1280,
    800,
    `<div class="${shot.light ? 'light-theme' : ''}"><div class="bg" style="background-image:url(${srcUrl(`bg/${shot.bg}.jpg`)})"></div>${text}${win}</div>`
  );
}

const PROMOS = [
  // Small promo tile: 440x280
  {
    name: 'small-tile-440x280',
    w: 440,
    h: 280,
    html: baseHtml(
      440,
      280,
      `<div class="bg" style="background-image:url(${srcUrl('bg/hero.jpg')});background-position:center bottom"></div>
       <div class="t" style="left:36px;top:40px;width:368px;text-align:center">
         <img src="${fileUrl(ICON_WHITE)}" style="width:62px;height:62px;display:block;margin:0 auto 14px;filter:drop-shadow(0 6px 18px rgba(56,189,248,0.35))">
         <div style="font-size:38px;font-weight:800;letter-spacing:-1.2px;line-height:1.04;color:#ffffff">RequestKit</div>
         <div style="font-size:15.5px;margin-top:10px;color:rgba(226,232,240,0.92);font-weight:500">Open-source HTTP header manager</div>
       </div>`
    ),
  },
  // Marquee promo tile: 1400x560
  {
    name: 'marquee-1400x560',
    w: 1400,
    h: 560,
    html: baseHtml(
      1400,
      560,
      `<div class="bg" style="background-image:url(${srcUrl('bg/hero.jpg')});background-position:center 68%"></div>
       <div class="t" style="left:92px;top:82px;width:620px">
         <div style="display:flex;align-items:center;gap:18px;margin-bottom:20px">
           <img src="${fileUrl(ICON_WHITE)}" style="width:64px;height:64px;display:block;filter:drop-shadow(0 6px 20px rgba(56,189,248,0.35))">
           <span class="badge" style="margin:0">Free &amp; Open Source</span>
         </div>
         <h1 style="font-size:66px;letter-spacing:-2px">RequestKit</h1>
         <p style="font-size:24px;margin-top:16px;line-height:1.4">Modify HTTP headers with wildcard patterns, profiles &amp; dynamic variables.</p>
       </div>
       <div class="win" style="left:822px;top:54px;width:274px;height:400px;transform:rotate(-4deg)"><img src="${srcUrl('raw/popup-dark.png')}"></div>
       <div class="win" style="left:1032px;top:104px;width:274px;height:400px;transform:rotate(3.5deg)"><img src="${srcUrl('raw/popup-light.png')}"></div>`
    ),
  },
];

const chrome = await launchChrome({ loadExtension: false });
const tmpHtml = path.join(os.tmpdir(), 'requestkit-cws-compose.html');
try {
  const render = async (html, w, h, outPath) => {
    fs.writeFileSync(tmpHtml, html);
    const page = await openPage(chrome.cdp, fileUrl(tmpHtml), {
      width: w,
      height: h,
      scale: 1,
    });
    try {
      await page.screenshot(outPath);
    } finally {
      await page.close();
    }
    // Chrome Web Store requires 24-bit PNG with no alpha channel
    execFileSync(MAGICK, [outPath, '-alpha', 'off', `PNG24:${outPath}`]);
  };

  for (const shot of SHOTS) {
    await render(
      buildShotHtml(shot),
      1280,
      800,
      path.join(OUT, 'screenshots', `${shot.name}.png`)
    );
  }

  for (const promo of PROMOS) {
    await render(
      promo.html,
      promo.w,
      promo.h,
      path.join(OUT, 'promo', `${promo.name}.png`)
    );
  }

  console.log('ok', OUT);
} finally {
  fs.rmSync(tmpHtml, { force: true });
  await chrome.close();
}
