# Chrome Web Store Listing Kit

Copy-paste material for the Chrome Web Store listing. Listing quality is a
ranking factor and the primary conversion surface; this kit leads with the
trust contract because that is the category's open wound.

## Title (max 45 characters)

> RequestKit — Modify HTTP Headers

Alternative if search ranking for "modheader" matters more than brand:

> RequestKit: Free Header Editor

## Summary (max 132 characters)

> Inject, override, or remove request headers with wildcard patterns and
> profiles. Free forever — no account, no ads, no telemetry.

## Description

```
Modify HTTP request and response headers the way it should work: free,
private, and reliable on Manifest V3.

THE TRUST CONTRACT
• Free forever — unlimited rules, unlimited profiles, no Pro tier
• No account, no sign-in, no cloud — your rules stay in your browser
• No ads, no sponsored tabs, no telemetry — zero network calls of its own
• Open source — audit every line: github.com/navbytes/RequestKit

ZERO PAGE OVERHEAD
RequestKit modifies headers through Chrome's native declarativeNetRequest
engine. It injects no content scripts and runs no code in your pages, so
it adds nothing to page load time. Built MV3-native from day one — not a
ported legacy extension that breaks when Chrome tightens the rules.

FOR DEVELOPERS
• Wildcard URL patterns: protocol, domain, path, query, port
  (*.staging.example.com/api/*)
• Profiles: group rules by environment (dev / staging / prod) and switch
  from the toolbar
• Dynamic variables: ${uuid()}, ${timestamp()}, ${base64()}, custom
  ${variables} with rule > profile > global scoping
• One-click presets for Authorization, X-Api-Key, X-Request-Id and more
• DevTools panel: see which rules matched and how variables resolved —
  proof your headers are actually applied
• Toolbar badge shows how many rules apply to the current tab
• Plain-JSON import/export — version-control your setup

SWITCHING FROM MODHEADER?
Import your exported ModHeader profiles in one click — RequestKit detects
the format automatically and converts profiles, headers, and URL filters.

WHY THE BROAD PERMISSION?
Any extension that modifies headers needs host access for the sites you
target. Your rules decide what is matched; everything else is untouched.
RequestKit never reads page content, never phones home, and collects
nothing. Privacy policy:
github.com/navbytes/RequestKit/blob/main/PRIVACY_POLICY.md
```

## Category & language

- Category: **Developer Tools**
- Language: English (Hindi localization ships in-package via `_locales`)

## Store Assets (`store-listing/assets/`)

All Chrome Web Store visual assets are generated reproducibly from the built
extension (`dist/`) via zero-dependency headless Chrome CDP, ImageMagick, and
FFmpeg (`npm run build && npm run store:assets`):

- **Screenshots (1280×800, 24-bit PNG, no alpha)** in `store-listing/assets/screenshots/`:
  1. `01-popup.png` — **Modify HTTP headers in one click**: Add, override, or remove request & response headers natively via Declarative Net Request.
  2. `02-templates.png` — **Start fast with built-in presets**: Apply CORS, Bearer Auth, or custom User-Agent rules straight from the popup.
  3. `03-rules-dashboard.png` — **Organize rules across profiles**: Switch cleanly between Dev, Staging, and QA header sets without conflicts.
  4. `04-dark-mode.png` — **Zero telemetry, 100% open source**: No accounts, no ads, no cloud sync—every rule stays local in your browser.
  5. `05-variables.png` — **Dynamic variables & ModHeader import**: Reuse tokens across rules and migrate existing ModHeader profiles in seconds.
- **Promo tiles (24-bit PNG, no alpha)** in `store-listing/assets/promo/`:
  - `small-tile-440x280.png` (440×280)
  - `marquee-1400x560.png` (1400×560)
- **Promo video (1920×1080 H.264 MP4, 30 fps)** in `store-listing/assets/video/`:
  - `requestkit-promo.mp4`

Regenerate individually with `npm run store:screenshots`, `npm run store:compose`,
or `npm run store:video` (or all at once via `npm run store:assets`).

## Promo copy variants (for launch posts)

- Show HN: "RequestKit – open-source ModHeader alternative with no
  account, no ads, no rule caps"
- r/webdev: lead with the MV2 shutdown stranding Header Editor users and
  ModHeader's monetization turn; position RequestKit as the boring,
  trustworthy option.

## Listing hygiene checklist

- [x] Five 1280×800 24-bit PNG screenshots generated (`store-listing/assets/screenshots/`)
- [x] Small (440×280) and marquee (1400×560) promo tiles generated (`store-listing/assets/promo/`)
- [x] 1080p promo video generated (`store-listing/assets/video/requestkit-promo.mp4`)
- [ ] Privacy policy URL set (PRIVACY_POLICY.md or a hosted page)
- [ ] All five screenshots and promo tiles uploaded to Chrome Web Store dashboard
- [ ] "Single purpose" description: "Modify HTTP request/response headers
      on user-defined URL patterns"
- [ ] Permission justifications filled in (copy from the "why the broad
      permission" section above)
- [ ] Support email + GitHub issues link set
- [ ] Ask early GitHub users for honest store reviews after launch —
      listings with ~10 genuine reviews rank measurably better than
      zero-review listings
