# The Serial Sales Community: Next.js v3

## Quick Start
```bash
npm install && npm run dev
# http://localhost:3000
```

## Deploy → Vercel
Push contents of this folder to the ROOT of your GitHub repo. Vercel auto-detects Next.js.

## Images included (place in public/images/)
- `logo-white-bg.png` / `logo-transparent.png`: logos ✓
- `team/dylan-presenting.jpg`: Dylan presenting to room ✓ → About section
- `events/meetup-trophies.jpg`: 3rd Annual Meet Up group shot ✓ → Wins section
- `trophies/trophies-real.jpg`: trophies lined up on floor ✓ → Wins section
- `trophies/trophies-promo.png`: TSSC Trophies graphic ✓ → Wins section
- `events/outdoor-meeting.jpg`: outdoor member session ✓ → Events section
- `events/presentation.jpg`: live workshop ✓ → Events section
- `events/community-night.jpg`: group night out ✓ → Events section
- `process-timeline.png`: 6-month student timeline ✓ → Process section

## Adding proof screenshots
Drop into `public/images/proof/` and add to `data/content.js`:
```js
{ id: 13, src: '/images/proof/proof-13.jpg', alt: 'Member win' }
```

## Adding testimonial videos
In `data/content.js`, find `testimonialCarousels` and add to any carousel array:
```js
{ id: 19, label: '$15k first month', sub: 'Before: Retail', videoId: 'YOUR_YT_ID', platform: 'youtube' }
```

## Sales Role of the Day

One template serves every role at `/srotd/<keyword>`. The first role is `/srotd/sts`. Unknown keywords 404. Pages send `noindex`.

### Add a role

1. Copy `data/srotd/sts.json` to `data/srotd/<keyword>.json`.
2. Set `keyword` to that same slug (lowercase letters, numbers, hyphens). The filename and the `keyword` field must match. `confirmation` is reserved. `/srotd/confirmation` is the shared inbox page for every role.
3. Drop the square slide in `public/srotd/` and set `heroImage` to that path, for example `/srotd/sts.jpg`. That is the only per-role content. The heading, the small line, and the Beehiiv form are shared.

The page does not rewrite the URL. Beehiiv reads the address the visitor loaded, including `/srotd/<keyword>`.

The confirmation creative is `SROTD_CONFIRM_IMAGE` in `app/srotd/confirmation/page.js`. Leave it empty and no image is rendered.

The signup slot is `components/srotd/SrotdSignup.js`. It mounts Dylan's Beehiiv embed in place. The page does not call the Beehiiv API and does not need `BEEHIIV_API_KEY`.

## Resume Bullet Rewriter

`/resume-builder` is a password-gated tool for rewriting Work Experience bullet points for past jobs into four one-line Google Docs bullets per role. It does not rewrite a full resume (no summary, header, education, or skills). It is not linked from the public lander.

Env vars for the Vercel project:

- `RESUME_BUILDER_PASSWORD`: required. Unset means the page and `/api/resume-builder/*` fail closed.
- `RESUME_BUILDER_SESSION_SECRET`: optional cookie signing secret. Falls back to `RESUME_BUILDER_PASSWORD`.
- `XAI_API_KEY`: required for Grok parse, interview, generate, tighten, and regenerate. `xAPI_TSSC_Resume_Builder` is used when `XAI_API_KEY` is unset.
- `XAI_MODEL`: optional. Defaults to `grok-4.3` with reasoning effort `none`, a fast non-thinking pass. `grok-4.7` reasons by default and can time out bullet generation. Retired slugs such as `grok-4-fast-non-reasoning` still resolve, and xAI serves them as this same fast setting. If xAI returns a capacity, rate-limit, overload, or truncated JSON error, the helper retries across `grok-4.3`, `grok-4-1-fast-non-reasoning`, `grok-4-fast-non-reasoning`, and `grok-3-fast`, skipping any slug that 404s. If every attempt is still busy, the tool shows `Our writing assistant is temporarily busy. Please try again in a moment.`

## Wins Challenge

`/wins-challenge` reads tallies from `data/wins-challenge.json`. `GET /api/wins-challenge` returns that file, then fills a null `winner` when a drawing has been locked and adds a `drawing` object on every month. A tally bot can still replace the file in a pull request. Do not infer a winner from the leaderboard. If a month has no announcement and no locked drawing, `winner` stays `null`.

The page treats the current month as the `YYYY-MM` key in America/Chicago when that month is in the file. Otherwise it uses the latest month in the file. The wheel lists months that do not have a winner yet. Visitors can look. Only an admin can spin, mark someone not present, or lock the final winner.

Open `/wins-challenge?admin=YOUR_KEY` once. If `WINS_ADMIN_KEY` matches, the key is saved in localStorage and the query string is removed. The page also has a password sign-in. A password that matches any `WINS_ADMIN_USERS` hash signs that person in and stores a 30-day token for their email, not the password. The shared `WINS_ADMIN_KEY` works in that same field. Sending email and password together still works. After a spin, **Not present - spin again** drops that person from this drawing and spins again. **Final winner** locks the month. Both are written to Vercel Blob (`wins-challenge/drawings.json`) with a timestamp, so a reload or another device sees the same log. History shows `Winner: X. Picked but not present: A, B.`

Env vars for the Vercel project:

- `WINS_ADMIN_KEY`: shared secret for the drawing buttons. Still works on its own.
- `WINS_ADMIN_USERS`: optional JSON list. Each item is `{"email":"carolyn@serialsales.co","hash":"scrypt$<salt hex>$<hash hex>"}`. The sign-in form asks for the password only. Every hash is checked, and the token is issued for the matching email. Emails are matched in lowercase when email and password are both sent. Build the hash with `printf '%s' 'the-password' | node scripts/hash-wins-password.mjs`. Do not commit the hash or the password.
- `BLOB_READ_WRITE_TOKEN`: from a Blob store connected to the project. A connected private store may set `BLOB_STORE_ID` instead and use Vercel OIDC. Reads and writes use private access unless `BLOB_ACCESS=public`.

Names in the file must be first name plus last initial (`Alex P.`). A single first name is fine when that is all Circle has (`Billie`). The page shortens anything longer before it renders. Drawing names are stored the same way.

### Schema

```json
{
  "generatedAt": "2026-11-03T21:17:59Z",
  "tiers": { "Life Changer": 7, "Record Breaker": 6, "Offer Accepted": 5, "Commission Earned": 4, "Community Assist": 3, "Interview Win": 2, "Other": 1 },
  "months": [
    {
      "month": "2026-11",
      "winner": null,
      "tally": [
        {
          "memberId": "123",
          "name": "Alex P.",
          "avatarUrl": "https://example.com/a.jpg",
          "points": 7,
          "entries": [
            { "postId": 1, "date": "2026-11-02T15:00:00.000Z", "topic": "Life Changer", "points": 7 }
          ]
        }
      ]
    }
  ],
  "meta": { "spaceUrl": "https://the-serial-sales-community.circle.so/c/wins" }
}
```

- `generatedAt`: ISO timestamp for when the file was built.
- `tiers`: topic name to point value. The page sorts these highest first.
- `months`: oldest first. `month` is `YYYY-MM`.
- `winner`: `null`, or `{ name, avatarUrl, sourceUrl }`. `sourceUrl` is the announcement post. `null` means unknown. The API replaces a null winner with `{ name, avatarUrl, sourceUrl: null }` when a drawing final winner is locked. Do not infer a winner from the leaderboard.
- `prize`: short formal prize line shown beside the month. A month can have a prize before the winner is called.
- `drawing`: API only. `{ absent, finalWinner, assignedWinner, prize }`. `assignedWinner` is an admin pick and replaces the file winner on the page. `prize` is an optional override of the file prize. Not stored in the tally file. A signed-in admin can assign a member and edit the prize. Do not infer a winner from the leaderboard.
- `tally`: one object per member. `points` is the slice weight. When `entries` lists the posts, those points must add up to `points`, and `entries[].topic` should be a key in `tiers`. An empty `entries` list means the per-post tiers are unknown: the page shows the point total and leaves the tier line off.
- `meta`: notes for the bot. The page only reads `meta.spaceUrl`.
