# Count visits on the website without sending secrets

trymuxr.com counts page views, referrers, UTM tags and the install, download and
GitHub buttons with the project's own Umami server. No URL fragment and no query
except `utm_*` leaves the browser, `/pair` loads no tracker, and only the public
hostname is counted.

## Sub-features

- `apps/site/src/analytics.ts` owns the server, the website id and the pages' CSP.
- `apps/site/docs/web/analytics.js` owns what is sent and which clicks count.
- The Website section of `apps/site/docs/site/privacy.md` says what is counted.
- The links muxr publishes carry UTM tags: `README.md`, `docs/npm-readme.md`,
  `docs/INSTALL.md` and the npm homepage in `scripts/release/application/pack.mjs`.

## How to get to it (user POV)

- Open any page of trymuxr.com; click an install, download or GitHub button.
- Open a pairing link (`https://trymuxr.com/pair#…`) without the app installed.

## Driving it with the private stack

Preconditions: `yarn install`, `chromium` on PATH (or `CHROMIUM=`), network for
the counting server's script.

- `done-done run site-counting` builds `apps/site`, runs its journey (which pages carry
  the tag and CSP) and drives it in a private headless Chromium (`siteCountingLab.mjs`). Events are recorded and answered in
  the browser; none reaches the server.
- `outgoing-requests.txt` holds every payload and each check's PASS or FAIL; the
  screenshots show the privacy page's Website section and the landing page's
  trust statements.

## Gotchas

- Never open the real site in a lab browser without interception: it is counted.
- A tag added straight to the page would run without the filter; `analytics.js`
  adds the server's script itself for that reason.
- The server's script is not pinned. Re-run this journey after upgrading Umami.
