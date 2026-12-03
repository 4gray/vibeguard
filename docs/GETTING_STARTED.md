# Getting started with VibeGuard

See [installation options](../README.md#install) for macOS downloads and source setup. For a build without notarization, see [Opening an ad-hoc signed build](RELEASING.md#opening-an-ad-hoc-signed-build).

On first launch, take the five-step welcome tour or select **Skip tour** to open the workspace. You can revisit it from **Settings → Appearance → Replay welcome tour**.

![Welcome tour showing the merge checks for a sample pull request](screenshots/welcome-tour.png)

## Demo mode

VibeGuard starts with sample pull requests, builds, reviews, and repository rules. Assessments and chat use scripted responses by default. Demo activity stays separate from connected repositories.

Open Settings from the avatar at the bottom of the sidebar. Use **Settings → Connections → Demo mode** to switch to your own repositories.

## Connect Bitbucket Cloud

1. Create an [Atlassian API token with scopes](https://id.atlassian.com/manage-profile/security/api-tokens) for the **Bitbucket** app. Grant `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `read:pipeline:bitbucket`, and `read:user:bitbucket`. The user scope identifies your account so VibeGuard can find your PRs.
2. In **Settings → Connections**, turn off **Demo mode**. Enter your Atlassian account email, workspace, and token, then click **Save** and **Test**.
3. Choose **Add repository** and enter the workspace, repository slug, and path to its local clone. VibeGuard reads `.agents/harness.yaml` from the clone when present.
4. Open the repository to see your PRs. Use **Waiting for my review** to find PRs that list you as a reviewer.

Reading Bitbucket branch restrictions requires repository admin access. When VibeGuard cannot read those restrictions, it assumes zero required approvals.

## Connect GitHub.com

1. In **Settings → Connections → GitHub**, select **Sign in to GitHub** and enter the one-time code on GitHub in your browser.
2. Select **Choose repositories**. Install the GitHub App on the repositories you want to review, request access if needed, or change an existing installation with **Manage access**.
3. Choose **Refresh access**, select a repository, and open it to see its PRs.
4. To use local rules and PR worktrees, open that repository’s settings and **Attach folder**. Choose an existing checkout with a matching GitHub remote.

GitHub and Bitbucket repositories can be open in the same workspace. Builds without a GitHub App registration show a setup message in Connections. [Configure a development or release build](DEVELOPMENT.md#githubcom-device-flow).

Open **Checks** on a GitHub PR to see its check runs and commit statuses. In the adjacent **GitHub Actions** section, expand a workflow to see jobs and open a job or step log. Private repositories need **Actions: Read-only**. If a log is unavailable, you can open the job on GitHub.

## Connect Cursor

1. In **Settings → Connections → Coding agent**, select **Cursor**. Under **Cursor**, select **Sign in with Cursor** or paste an API key from **Cursor Dashboard → API Keys**. Browser sign-in creates a key named **VibeGuard** in the dashboard. Connections shows when the key expires.
2. Click **Test** to check your connection and model catalog.
3. To try Cursor with sample PRs, keep demo mode on, enable **Assess demo PRs with real Cursor**, and reassess a PR. This uses your Cursor plan.
4. Pick models in each repository’s settings. Set the daily limit and check usage in **Settings → Models and budget**.

Assessments and chat run through the [Cursor TypeScript SDK](https://cursor.com/docs/sdk/typescript). VibeGuard uses the PR’s Git worktree for review context. It caches assessments by head commit, rule set, and model and reassesses new commits within the daily budget. Cursor Free returns `plan_required` for SDK access.

![Connections settings showing the Cursor sign-in option](screenshots/5-cursor-connection.png)

## Connect Codex

1. Install the [Codex CLI](https://developers.openai.com/codex/cli/) (VibeGuard was verified with 0.162.1).
2. In **Settings → Connections → Coding agent**, select **Codex**. VibeGuard detects an existing Codex CLI sign-in with ChatGPT. Use **Sign in with ChatGPT** to start local Codex’s browser sign-in, or **Check connection** after installing or signing in from the CLI.
3. Pick review and chat models in the repository settings. The initial `auto` setting uses the default model from your Codex catalog. Switching agents restores that agent’s model choices for each repository. The active agent applies to both GitHub and Bitbucket repositories.
4. To try it with synthetic PRs, leave demo mode on and enable **Assess demo PRs with real Codex**. Real PR review, chat and patch proposals use an attached local checkout.

VibeGuard uses the [Codex App Server](https://developers.openai.com/codex/app-server/). Review and chat read the PR worktree. Proposals edit a separate worktree and open as a patch for approval. Codex reports model and token counts. The dollar budget applies to reported charges, and ChatGPT plan usage is available in Codex.

![Connections settings showing a synthetic ChatGPT account connected through Codex](screenshots/codex/connections-paper-light.png)

## Connect Jira and Confluence

In **Settings → Connections → Jira and Confluence**, enter your Atlassian site, account email, and an Atlassian API token without scopes. Click **Save** and **Test**. VibeGuard reads Jira issues linked to PRs and can load Confluence rule pages configured in **Settings → Company rules**.

VibeGuard encrypts the connection credentials it manages with Electron `safeStorage` backed by the macOS Keychain and stores the encrypted values in its local SQLite database. Saving credentials requires encryption to be available.

## Appearance

The default is **Midnight** in dark mode, with an English interface. **Settings → Appearance** offers light, dark, and system modes, six themes, and a choice of English or Russian. The agent uses the selected interface language.

![Appearance settings showing themes and light and dark modes](screenshots/7-appearance.png)

## Diagnostics

**Settings → Self-check** tests Bitbucket, the selected coding agent, Jira, Confluence, and local clones. It also compares live Bitbucket responses with the fields VibeGuard reads. **Copy report** produces an English Markdown report that omits tokens, email addresses, and code. See the [self-check notes](PHASE8.md) for details.
