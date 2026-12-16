// Builds the silent 1920x1080 Chrome Web Store promo video
// (store-listing/assets/video/requestkit-promo.mp4) using real scripted UI
// interactions captured via Chrome CDP Page.startScreencast, composited with
// ffmpeg and ImageMagick rounded-corner masks.
//
// Requires: google-chrome, ffmpeg, ffprobe, and ImageMagick (magick || convert).
// Usage: node scripts/store-video.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findImageMagick,
  launchFixture,
  openPage,
  sleep,
} from './store-fixture.mjs';

const SRC = path.resolve('store-listing/source');
const OUT = path.resolve('store-listing/assets/video');
const ICON_WHITE = path.resolve('src/assets/icons/icon-white-128.png');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'requestkit-video-'));
fs.mkdirSync(OUT, { recursive: true });

const MAGICK = findImageMagick();
const FPS = 30;
const fileUrl = p => `file://${p}`;
const srcUrl = rel => fileUrl(path.join(SRC, rel));

const ff = (...args) =>
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });

const probeDuration = file =>
  Number(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      file,
    ])
      .toString()
      .trim()
  );

// Injects a visible animated cursor ring with click scale feedback since
// headless Chrome does not draw an OS pointer.
const CURSOR_SCRIPT = `(() => {
  const cur = document.createElement('div');
  cur.id = '__rk_cursor';
  cur.style.cssText =
    'position:fixed;z-index:999999;width:24px;height:24px;border-radius:50%;' +
    'background:rgba(15,23,42,0.72);border:2.5px solid #ffffff;' +
    'box-shadow:0 4px 12px rgba(0,0,0,0.45);pointer-events:none;' +
    'transform:translate(-50%,-50%);left:-60px;top:-60px;' +
    'transition:transform 0.1s ease-out;';
  document.body.append(cur);
  addEventListener('mousemove', e => {
    cur.style.left = e.clientX + 'px';
    cur.style.top = e.clientY + 'px';
  }, true);
  addEventListener('mousedown', () => {
    cur.style.transform = 'translate(-50%,-50%) scale(0.72)';
  }, true);
  addEventListener('mouseup', () => {
    cur.style.transform = 'translate(-50%,-50%) scale(1)';
  }, true);
})();`;

async function encodeFramesToMp4(frames, totalMs, outFile) {
  const totalFrames = Math.max(1, Math.round((totalMs / 1000) * FPS));
  await new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        '-framerate',
        String(FPS),
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-crf',
        '17',
        '-pix_fmt',
        'yuv420p',
        outFile,
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] }
    );

    proc.on('error', reject);
    proc.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });

    let frameIdx = 0;
    let k = 0;

    const writeNext = () => {
      while (k < totalFrames) {
        const targetMs = (k / FPS) * 1000;
        while (
          frameIdx + 1 < frames.length &&
          frames[frameIdx + 1].t <= targetMs
        ) {
          frameIdx++;
        }
        k++;
        if (!proc.stdin.write(frames[frameIdx].buf)) {
          proc.stdin.once('drain', writeNext);
          return;
        }
      }
      proc.stdin.end();
    };

    writeNext();
  });
}

const fixture = await launchFixture();
try {
  const recordPopupClip = async (name, theme, script) => {
    const page = await fixture.openPopup(theme);
    await page.eval(CURSOR_SCRIPT);
    await sleep(150);

    const frames = [];
    const t0 = performance.now();

    // Capture frame 0 immediately so initial pause is crisp
    const initial = await page.cdp.send(
      'Page.captureScreenshot',
      { format: 'png' },
      page.sessionId
    );
    frames.push({ t: 0, buf: Buffer.from(initial.data, 'base64') });

    const offFrame = page.cdp.on(
      `${page.sessionId}:Page.screencastFrame`,
      params => {
        const t = performance.now() - t0;
        frames.push({ t, buf: Buffer.from(params.data, 'base64') });
        page.cdp
          .send(
            'Page.screencastFrameAck',
            { sessionId: params.sessionId },
            page.sessionId
          )
          .catch(() => {});
      }
    );

    await page.cdp.send(
      'Page.startScreencast',
      { format: 'png', maxWidth: 768, maxHeight: 1120, everyNthFrame: 1 },
      page.sessionId
    );

    const pos = { x: 200, y: 500 };
    const glideTo = async (tx, ty, steps = 20) => {
      const sx = pos.x;
      const sy = pos.y;
      for (let i = 1; i <= steps; i++) {
        // Smooth cubic ease-in-out
        const p = i / steps;
        const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const x = sx + (tx - sx) * ease;
        const y = sy + (ty - sy) * ease;
        await page.mouseMove(x, y);
        await sleep(16);
      }
      pos.x = tx;
      pos.y = ty;
    };

    const getBox = async selectorExpr => {
      const box = await page.eval(`(() => {
        const el = (${selectorExpr});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (!box) throw new Error(`Element not found: ${selectorExpr}`);
      return box;
    };

    const typeText = async (text, delayMs = 85) => {
      for (const ch of text) {
        await page.cdp.send(
          'Input.dispatchKeyEvent',
          { type: 'char', text: ch },
          page.sessionId
        );
        await sleep(delayMs);
      }
    };

    await script(page, { glideTo, getBox, typeText });

    const finalShot = await page.cdp.send(
      'Page.captureScreenshot',
      { format: 'png' },
      page.sessionId
    );
    const totalMs = performance.now() - t0;
    frames.push({ t: totalMs, buf: Buffer.from(finalShot.data, 'base64') });

    await page.cdp.send('Page.stopScreencast', {}, page.sessionId);
    offFrame();
    await page.close();

    const file = path.join(TMP, `${name}.mp4`);
    await encodeFramesToMp4(frames, totalMs, file);
    return file;
  };

  // Clip 1 (Light mode): Toggle a rule, switch profiles in ProfileSwitcher,
  // and open the built-in Template Browser.
  const clip1 = await recordPopupClip(
    'popup-workflow',
    'light',
    async (page, { glideTo, getBox }) => {
      await sleep(1000);

      // 1. Toggle the first active rule's enable/disable eye button
      const toggleBox = await getBox(
        `document.querySelector('button[aria-label="Disable rule"], button[aria-label="Enable rule"]')`
      );
      await glideTo(toggleBox.x, toggleBox.y);
      await page.clickAt(toggleBox.x, toggleBox.y);
      await sleep(1000);

      // 2. Switch profile from Staging API -> Development in ProfileSwitcher
      const selectBox = await getBox(`document.querySelector('select')`);
      await glideTo(selectBox.x, selectBox.y);
      await page.clickAt(selectBox.x, selectBox.y);
      await sleep(250);
      await page.eval(`(() => {
        const sel = document.querySelector('select');
        sel.value = 'dev-profile';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      await sleep(1500);

      // 3. Open Browse Templates in the popup
      const tmplBox = await getBox(
        `[...document.querySelectorAll('button')].find(b => /template/i.test(b.textContent || ''))`
      );
      await glideTo(tmplBox.x, tmplBox.y);
      await page.clickAt(tmplBox.x, tmplBox.y);
      await page.waitFor(`Boolean(document.querySelector('[role="dialog"]'))`);
      await sleep(1600);
    }
  );

  // Reseed clean state before recording Clip 2 in dark mode
  await fixture.reseed();

  // Clip 2 (Dark mode): Open Templates and search for Bearer auth preset
  const clip2 = await recordPopupClip(
    'popup-dark-templates',
    'dark',
    async (page, { glideTo, getBox, typeText }) => {
      await sleep(1000);

      const tmplBox = await getBox(
        `[...document.querySelectorAll('button')].find(b => /template/i.test(b.textContent || ''))`
      );
      await glideTo(tmplBox.x, tmplBox.y);
      await page.clickAt(tmplBox.x, tmplBox.y);
      await page.waitFor(`Boolean(document.querySelector('[role="dialog"]'))`);
      await sleep(900);

      const searchBox = await getBox(
        `document.querySelector('[role="dialog"] input[type="text"], [role="dialog"] input')`
      );
      await glideTo(searchBox.x, searchBox.y);
      await page.clickAt(searchBox.x, searchBox.y);
      await sleep(250);
      await typeText('Bearer', 95);
      await sleep(1900);
    }
  );

  // ---- Render 1920x1080 scene backdrop frames ----
  const css = `
    * { box-sizing: border-box; margin: 0; }
    body {
      width: 1920px;
      height: 1080px;
      overflow: hidden;
      position: relative;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      color: #f8fafc;
    }
    .bg { position: absolute; inset: 0; background-size: cover; background-position: center; }
    .bg::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(95deg, rgba(9, 12, 32, 0.56) 0%, rgba(9, 12, 32, 0.22) 50%, rgba(9, 12, 32, 0.04) 80%);
    }
    .light .bg::after {
      background: linear-gradient(180deg, rgba(248, 250, 252, 0.62) 0%, rgba(248, 250, 252, 0.12) 34%, rgba(248, 250, 252, 0) 60%);
    }
    .t { position: absolute; z-index: 2; text-shadow: 0 3px 30px rgba(6, 10, 34, 0.55); }
    .light .t { color: #0f172a; text-shadow: none; }
    h1 { font-weight: 800; letter-spacing: -2.4px; line-height: 1.05; }
    p { font-weight: 500; line-height: 1.38; color: rgba(226, 232, 240, 0.94); text-shadow: 0 2px 18px rgba(6, 10, 34, 0.5); }
    .light p { color: #334155; text-shadow: none; }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 8px 18px;
      border-radius: 999px;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      margin-bottom: 24px;
      color: #7dd3fc;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(125, 211, 252, 0.28);
    }
    .w {
      position: absolute;
      z-index: 2;
      border-radius: 22px;
      background: #0f172a;
      box-shadow: 0 56px 120px -28px rgba(4, 7, 26, 0.78), 0 0 0 1px rgba(255, 255, 255, 0.22);
    }
    .light .w {
      background: #ffffff;
      box-shadow: 0 42px 96px -24px rgba(15, 23, 42, 0.24), 0 0 0 1px rgba(15, 23, 42, 0.12);
    }
  `;

  const renderFrame = async (name, bg, body, light = false) => {
    const htmlFile = path.join(TMP, `${name}.html`);
    const outPng = path.join(TMP, `${name}.png`);
    fs.writeFileSync(
      htmlFile,
      `<!doctype html><meta charset="utf-8"><style>${css}</style><body class="${light ? 'light' : ''}"><div class="bg" style="background-image:url(${srcUrl(`bg/${bg}.jpg`)})"></div>${body}</body>`
    );
    const p = await openPage(fixture.cdp, fileUrl(htmlFile), {
      width: 1920,
      height: 1080,
      scale: 1,
    });
    try {
      await p.screenshot(outPng);
    } finally {
      await p.close();
    }
    return outPng;
  };

  // Exact 384:560 popup aspect ratio (626 x 912) centered vertically in 1080p
  const POPUP = { x: 1126, y: 84, w: 626, h: 912 };
  const PAGE = { x: 200, y: 274, w: 1520, h: 744 };

  const popupCaption = (badge, h, sub) =>
    `<div class="t" style="left:116px;top:172px;width:890px">
      <div class="badge">${badge}</div>
      <h1 style="font-size:80px">${h}</h1>
      <p style="font-size:33px;margin-top:26px">${sub}</p>
    </div>
    <div class="w" style="left:${POPUP.x}px;top:${POPUP.y}px;width:${POPUP.w}px;height:${POPUP.h}px"></div>`;

  const pageCaption = (h, sub) =>
    `<div class="t" style="left:200px;top:62px;width:1520px">
      <h1 style="font-size:70px">${h}</h1>
      <p style="font-size:30px;margin-top:14px">${sub}</p>
    </div>
    <div class="w" style="left:${PAGE.x}px;top:${PAGE.y}px;width:${PAGE.w}px;height:${PAGE.h}px"></div>`;

  const fTitle = await renderFrame(
    'title',
    'hero',
    `<div class="t" style="left:160px;top:196px;width:1280px">
      <div style="display:flex;align-items:center;gap:24px;margin-bottom:30px">
        <img src="${fileUrl(ICON_WHITE)}" style="width:104px;height:104px;display:block;filter:drop-shadow(0 8px 26px rgba(56,189,248,0.38))">
        <span class="badge" style="margin:0;font-size:20px">Open-Source Chrome Extension</span>
      </div>
      <h1 style="font-size:124px;letter-spacing:-3.5px">RequestKit</h1>
      <p style="font-size:42px;margin-top:24px">Modify HTTP headers natively with Declarative Net Request.</p>
    </div>`
  );

  const fWorkflow = await renderFrame(
    'workflow',
    'hero',
    popupCaption(
      'Profiles & Rules',
      'Toggle rules &amp; switch<br>profiles in one click',
      'Manage Staging, Dev, and CORS header sets straight from the toolbar.'
    )
  );

  const fPresets = await renderFrame(
    'presets',
    'hero',
    popupCaption(
      'Dark Mode & Presets',
      'Start fast with<br>built-in presets',
      'Search and apply CORS, Bearer Auth, and debug headers in seconds.'
    )
  );

  const fOptionsRules = await renderFrame(
    'options-rules',
    'light',
    pageCaption(
      'Organize rules across profiles',
      'Wildcard URL patterns, request &amp; response headers, and priority ordering.'
    ),
    true
  );

  const fOptionsVars = await renderFrame(
    'options-vars',
    'light',
    pageCaption(
      'Dynamic variables &amp; ModHeader import',
      'Reuse scoped tokens, built-in functions, and migrate existing profiles in seconds.'
    ),
    true
  );

  const fEnd = await renderFrame(
    'end',
    'hero',
    `<div class="t" style="left:160px;top:216px;width:1280px">
      <img src="${fileUrl(ICON_WHITE)}" style="width:92px;height:92px;display:block;margin-bottom:26px;filter:drop-shadow(0 8px 26px rgba(56,189,248,0.38))">
      <h1 style="font-size:112px;letter-spacing:-3px">RequestKit</h1>
      <p style="font-size:40px;margin-top:22px">Free forever. Zero telemetry. 100% open source.</p>
    </div>`
  );

  // ---- Rounded-corner ImageMagick masks ----
  const makeMask = (name, w, h, r) => {
    const out = path.join(TMP, `${name}.png`);
    execFileSync(MAGICK, [
      '-size',
      `${w}x${h}`,
      'xc:black',
      '-fill',
      'white',
      '-draw',
      `roundrectangle 0,0,${w - 1},${h - 1},${r},${r}`,
      out,
    ]);
    return out;
  };
  const maskPopup = makeMask('mask-popup', POPUP.w, POPUP.h, 22);
  const maskPage = makeMask('mask-page', PAGE.w, PAGE.h, 22);

  // ---- Build individual video scenes ----
  const stillScene = (name, img, secs) => {
    const out = path.join(TMP, `${name}.mp4`);
    ff(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      img,
      '-vf',
      'format=yuv420p',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      out
    );
    return { out, secs };
  };

  const popupScene = (name, baseImg, clipFile) => {
    const secs = Math.max(2, probeDuration(clipFile) - 0.15);
    const out = path.join(TMP, `${name}.mp4`);
    ff(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      baseImg,
      '-i',
      clipFile,
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      maskPopup,
      '-filter_complex',
      `[1:v]fps=${FPS},scale=${POPUP.w}:${POPUP.h}:flags=lanczos,format=rgba[c];[2:v]format=gray[m];[c][m]alphamerge[r];[0:v][r]overlay=${POPUP.x}:${POPUP.y}:shortest=1,format=yuv420p`,
      '-c:v',
      'libx264',
      '-crf',
      '18',
      out
    );
    return { out, secs };
  };

  const pageScene = (name, baseImg, rawName, secs) => {
    const out = path.join(TMP, `${name}.mp4`);
    const frames = Math.round(secs * FPS);
    ff(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      baseImg,
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      path.join(SRC, 'raw', `${rawName}.png`),
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(secs),
      '-i',
      maskPage,
      '-filter_complex',
      `[1:v]crop=iw:ih*0.78:0:0,scale=iw*1.5:ih*1.5,zoompan=z='1+0.045*on/${frames}':x='iw/2-(iw/zoom/2)':y=0:d=1:s=${PAGE.w}x${PAGE.h}:fps=${FPS},format=rgba[c];[2:v]format=gray[m];[c][m]alphamerge[r];[0:v][r]overlay=${PAGE.x}:${PAGE.y}:shortest=1,format=yuv420p`,
      '-c:v',
      'libx264',
      '-crf',
      '18',
      out
    );
    return { out, secs };
  };

  const scenes = [
    stillScene('s0', fTitle, 3.4),
    popupScene('s1', fWorkflow, clip1),
    popupScene('s2', fPresets, clip2),
    pageScene('s3', fOptionsRules, 'options-rules-light', 4.8),
    pageScene('s4', fOptionsVars, 'options-variables-light', 4.8),
    stillScene('s5', fEnd, 3.4),
  ];

  // ---- Crossfade chain (0.9s xfade) ----
  const X = 0.9;
  const inputs = scenes.flatMap(s => ['-i', s.out]);
  let chain = '';
  let last = '[0:v]';
  let t = scenes[0].secs;
  scenes.slice(1).forEach((s, i) => {
    const tag = `[v${i + 1}]`;
    chain += `${last}[${i + 1}:v]xfade=transition=fade:duration=${X}:offset=${(t - X).toFixed(2)}${tag};`;
    last = tag;
    t += s.secs - X;
  });

  const finalFile = path.join(OUT, 'requestkit-promo.mp4');
  ff(
    ...inputs,
    '-filter_complex',
    chain.slice(0, -1),
    '-map',
    last,
    '-c:v',
    'libx264',
    '-crf',
    '21',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    finalFile
  );

  const dur = probeDuration(finalFile);
  const sizeMb = (fs.statSync(finalFile).size / (1024 * 1024)).toFixed(2);
  console.log('ok', finalFile, `${dur.toFixed(1)}s`, `${sizeMb} MB`);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
  await fixture.close();
}
