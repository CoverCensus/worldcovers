# Screenshot capture list -- `docs/getting-started.md`

Internal. Lives under `docs/devel/` so `HelpDocsView` does not publish it (`backend/common/api/help.py`).

All guide screenshots are currently captured and referenced in
`docs/getting-started.md`. Keep this checklist up to date when UI changes
require re-capturing a screen.

## Where the files go

```
frontend/public/assets/guide/12-create-account.png
```

referenced from the guide as:

```markdown
![The Create account form on the sign-in page](/assets/guide/12-create-account.png)
```

**This path is verified, not assumed.** Vite copies `frontend/public/` into `dist/` preserving
subdirectories, and Django serves `assets/<path:path>` from `FRONTEND_DIST / "assets"`
(`backend/woco/urls.py:57-62`). Everything *not* under `/assets/` falls through the SPA catch-all
(`urls.py:65-70`) and returns `index.html` instead of the image. Confirmed 2026-08-03 by building
and curling a test PNG: `200 image/png`.

## Capture conditions

- Capture on a test setup that matches the current production sign-up and
  review screens. Use an Editor test account and test Submissions for the
  review screens. Regular Editor work is on `hellowoco.app`.
- No real credentials, no real email addresses, no personal data in frame. Placeholder values only.
- Crop tight to the relevant control. Full-page shots only where the guide says "whole screen".
- Consistent browser width so the images look like one set.

## The list

| # | File | What it shows | Notes |
|---|---|---|---|
| 06 | `06-record-detail.png` | Record detail image and Marking Details panel | Refreshed without the retired review checkbox |
| 07 | `07-marking-confirm-bar.png` | Marking heading and Confirm review bar | Replaces `07-reviewed-checkbox.png` |
| 12 | `12-create-account.png` | **Create Account** form | Password fields empty; placeholder name and email |
| 13 | `13-check-your-email.png` | **Check Your Email** confirmation | Shown after submitting signup |
| 14 | `14-editor-dashboard-pending.png` | Editor Dashboard with **Status** set to **Pending** | Local demo submissions |
| 15 | `15-review-submission.png` | **Review This Submission** panel with **Approve**, **Reject**, and **Return** | Local demo submission |
| 16 | `16-editor-submit-buttons.png` | Editor action bar (**Save as Draft**, **Submit for Review**, **Submit & Approve**) | Shown in Step 6 |

## After capture

1. Replace each `<!-- screenshot: ... -->` comment in `docs/getting-started.md` with its
   markdown image tag and a real alt text.
2. `npm run build` in `frontend/`.
3. Load `/help/getting-started` and confirm every image renders.
4. `curl -I` one image and confirm `Content-Type: image/png`.
