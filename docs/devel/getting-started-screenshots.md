# Screenshot capture list -- `docs/getting-started.md`

Internal. Lives under `docs/devel/` so `HelpDocsView` does not publish it (`backend/common/api/help.py`).

The four missing images are marked with `<!-- screenshot: ... -->` comments
in the guide. Replace each comment with a Markdown image tag after adding
the corresponding file.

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

| # | File | What to capture | Notes |
|---|---|---|---|
| 12 | `12-create-account.png` | **Create account** form | Keep the password fields empty |
| 13 | `13-check-your-email.png` | **Check your email** confirmation | Use a placeholder address |
| 14 | `14-editor-dashboard-pending.png` | Editor Dashboard with **Status** set to **Pending** | Use test Submissions |
| 15 | `15-review-submission.png` | **Review this submission** panel with **Approve**, **Reject**, and **Return** | Use a test Submission |

## After capture

1. Replace each `<!-- screenshot: ... -->` comment in `docs/getting-started.md` with its
   markdown image tag and a real alt text.
2. `npm run build` in `frontend/`.
3. Load `/help/getting-started` and confirm every image renders.
4. `curl -I` one image and confirm `Content-Type: image/png`.
