// Captures crisp 2x DPR raw UI screenshots of the built RequestKit extension
// (dist/) into store-listing/source/raw/ using seeded profiles, rules, and
// variables.
//
// Usage: node scripts/store-screenshots.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { launchFixture, sleep } from './store-fixture.mjs';

const OUT = path.resolve(process.argv[2] || 'store-listing/source/raw');
fs.mkdirSync(OUT, { recursive: true });

const fixture = await launchFixture();
try {
  // 1. Popup in light & dark themes (active profile + matching rules for api.acme.dev)
  for (const theme of ['light', 'dark']) {
    const popup = await fixture.openPopup(theme);
    await popup.screenshot(path.join(OUT, `popup-${theme}.png`));
    await popup.close();
  }

  // 2. Popup with Template Browser open in dark theme
  {
    const popup = await fixture.openPopup('dark');
    await popup.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b =>
        /template|preset/i.test(b.textContent || '')
      );
      if (!btn) throw new Error('Template Browser button not found in popup');
      btn.click();
      return true;
    })()`);
    await popup.waitFor(
      `Boolean(document.querySelector('[role="dialog"]') && document.querySelector('[role="dialog"]').innerText.length > 40)`
    );
    await sleep(450);
    await popup.screenshot(path.join(OUT, 'popup-templates-dark.png'));
    await popup.close();
  }

  // 3. Options: Rules management dashboard (light & dark)
  // Scroll directly to the Rules heading so live rule cards and headers sit
  // cleanly at the top of the card with zero clipped banner above.
  for (const theme of ['light', 'dark']) {
    const page = await fixture.openOptions('rules', theme);
    await page.waitFor(
      `document.body.innerText.includes('Auth: Staging Token')`
    );
    await page.eval(`(() => {
      const heading = [...document.querySelectorAll('h2, h3')].find(el =>
        /^Rules \\(/i.test((el.textContent || '').trim())
      );
      if (heading) {
        const y = heading.getBoundingClientRect().top + window.scrollY - 28;
        window.scrollTo(0, Math.max(0, y));
      } else {
        window.scrollTo(0, 400);
      }
      return true;
    })()`);
    await sleep(400);
    await page.screenshot(path.join(OUT, `options-rules-${theme}.png`));
    await page.close();
  }

  // 4. Options: Variables manager (light) — frame Import/Export actions,
  // search/tag filters, and live variable rows cleanly.
  {
    const varsPage = await fixture.openOptions('variables', 'light');
    await varsPage.waitFor(`document.body.innerText.includes('api_token')`);
    await varsPage.eval(`(() => {
      const createBtn = [...document.querySelectorAll('button')].find(el =>
        /create variable/i.test((el.textContent || '').trim())
      );
      if (createBtn) {
        const y = createBtn.getBoundingClientRect().top + window.scrollY - 28;
        window.scrollTo(0, Math.max(0, y));
      } else {
        window.scrollTo(0, 960);
      }
      return true;
    })()`);
    await sleep(400);
    await varsPage.screenshot(path.join(OUT, 'options-variables-light.png'));
    await varsPage.close();
  }

  // 5. Options: Import/Export (light) — frame Export + ModHeader Import dropzone
  {
    const importPage = await fixture.openOptions('import-export', 'light');
    await importPage.eval(`(() => {
      const heading = [...document.querySelectorAll('h2, h3')].find(el =>
        /^Export Data/i.test((el.textContent || '').trim())
      );
      if (heading) {
        const y = heading.getBoundingClientRect().top + window.scrollY - 28;
        window.scrollTo(0, Math.max(0, y));
      } else {
        window.scrollTo(0, 420);
      }
      return true;
    })()`);
    await sleep(400);
    await importPage.screenshot(path.join(OUT, 'options-import-light.png'));
    await importPage.close();
  }

  console.log('ok', OUT);
} finally {
  await fixture.close();
}
