# Requested changes (Nov 26, 2026)

All four are built and tested locally. **Not pushed yet** (waiting for go-ahead).

## 1. Main website — Rentals section → reels ✅

- The "LIVE" listing slideshow is replaced by the client's property reels
  (`src/components/ui/ReelViewer.tsx`, list in `src/data/reels.ts`).
- 12 property reels play one after another; arrows, dots, sound on/off.
  Desktop shows the previous/next reels peeking at the sides.
- No more listing photos, prices, details or the thumbnail strip.
- Reels only download/play when the section is on screen; muted by default
  (browsers block autoplay with sound).

## 2. Main website — About Us → reel ✅

- The About photo is replaced by the 3 brand reels (NCI Properties,
  Available for Rent, Real Estate Tips), rotating, with sound toggle and dots.
- Text on the right unchanged.

## 3. Main website — Contact phone ✅

- (832) 621-6126 → **(832) 429-6309**, including the tap-to-call link.
- Open question: the old number is still in one lease packet template in the
  portal (`seed_wills_packet.py`) — change it too?

## 4. Main website — Footer social icons ✅

- X (Twitter) removed.
- Facebook + Instagram links live in the backend (`settings.py`, overridable
  with `SOCIAL_FACEBOOK_URL` / `SOCIAL_INSTAGRAM_URL` on Render) and are served by
  the public endpoint `GET /api/site-settings/`. The website fetches them; no links
  are hard-coded in the frontend. Open in a new tab.

## Reel files

- Originals stay in `REELS/` (git-ignored, not uploaded).
- Compressed copies (720p, fast-start) + preview images are in `public/reels/`
  (≈24 MB total, down from ≈39 MB). Only one reel loads at a time.
