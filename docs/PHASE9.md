# Phase 9: quick wins

## Background watcher and notifications
While the app runs, it looks at my open PRs and the PRs waiting for my review every few minutes (1, 3, 5 or 15; 3 by default). It tells what changed since the last look.

![Notifications](screenshots/notifications.png)

- **What it tells:**
  - a PR of mine is ready to merge;
  - a build fails (with the failed step), or passes again;
  - a reviewer requests changes or approves (n of m);
  - people leave new comments (Bugbot's notes do not count);
  - Bugbot finds a high or critical note;
  - someone asks for my review;
  - a PR of mine is merged or declined.
  
  Each kind can be switched off in **Settings → Notifications**.
- **Where:**
  - in the background, a macOS notification: at most three, then one that sums up the rest. A click opens the PR.
  - in front, a note in the corner, in the same stack as the assessment toasts. The PR list refreshes.
  - the **Recently** list on the Notifications screen keeps the last 50.
- **Dock badge:** the number of my open PRs that are ready to merge (can be switched off).
- **First look:** right after start it only remembers the state, so the app is quiet on launch. Merged or declined PRs are found by asking Bitbucket about the PRs that left the open list.
- **Demo mode:** the watcher sleeps, because demo data never changes. The Recently list shows demo events. **Send a test notification** works in both modes. Use it to check that macOS lets VibeGuard notify (System Settings → Notifications).
- **Cost:** none. It reads the same Bitbucket data as a list refresh. The agent is never called.

### Code
- `src/shared/domain/watch.ts`: the snapshot of a PR, `diffSnaps` (the rules), prefs.
- `src/main/watcher.ts`: the timer, the baseline (`watch.snap`), the kept events (`watch.events`) and the test event.
- `src/main/notify.ts`: `watchText` for system notifications (EN and RU). `index.ts` shows them and sets the Dock badge.
- `src/renderer/src/screens/Notifications.tsx`; toasts in `components/AssessNotices.tsx`.
- `PrRow.comments` is new: the PR's comment count from Bitbucket.

### Live check on the work Mac
1. Settings → Notifications → **Send a test notification**. Allow it if macOS asks.
2. Leave the app in the background. Push to one of your PRs or ask a colleague to comment. Within the interval, a notification arrives and a click opens the PR.
3. The Dock badge matches the number of Ready PRs in the list.
