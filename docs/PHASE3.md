# VibeGuard — Phase 3 brief: Jira and Confluence

Phase 2 checked PRs against the rules in the repository. Phase 3 adds the two sources a company keeps outside the repo: the **Jira ticket** (what the PR must do) and **Confluence** (ADRs and guidelines every repo follows).

## Decisions
- **REST with an API token, not the Atlassian MCP server.** The harness reads the ticket and the pages itself, so the same input gives the same prompt, results are cached, and nothing needs OAuth inside Electron. The agent gets the text in its prompt; it does not browse Atlassian.
- **One connection for both**: site, email and a classic Atlassian API token (no scopes; scoped tokens only work through `api.atlassian.com`). The token goes to safeStorage like the other secrets. It reads only what that account can see.
- **Company layer = one global list** of Confluence sources (space + optional label) on the new *Company rules* page. Each repo turns the layer on or off. **Team layer = one source per repo** (`PAY/label:guidelines`), typed in the repo settings and written to `harness.yaml` as `confluence: PAY/label:guidelines`.
- **Each Confluence page is one rule.** The body goes into the prompt as text, with an ADR's *Decision* section moved to the front so the 1,200-character cut keeps it. The agent gives it a verdict like any repo rule; "does not apply" is a pass. A page in two sources counts once, at the company level.
- Instructions still go inline with every message (Cursor gates `systemPrompt` per account).

## What it does
- **Connections**: *Jira and Confluence* section with Save, Test (`/rest/api/3/myself`) and Disconnect.
- **Jira** (`/rest/api/3/issue/{key}`): the key comes from the branch, title or description as before. Read: summary, status, type, the acceptance criteria and the parent epic. Criteria come from the *Acceptance criteria* / *Definition of done* / *Критерии приёмки* section of the description, or from a field set per repo (`jira: { acceptance_field: customfield_10042 }`). Epic progress counts the epic's children by status category (`/rest/api/3/search/jql`, `parent = KEY`).
- **Confluence** (`/wiki/rest/api/content/search`, CQL `type=page AND space="ENG" AND label="adr"`, follows `next` links up to 100 pages).
- **Caching**: issues 10 minutes, pages 30 minutes, in the store. A failed read falls back to the cache; with no cache the assessment runs without that layer and says so under the rules ("Confluence could not be read…").
- **Assessment**: the prompt gets the ticket with numbered criteria (`id=ac1…`) and the Confluence rules marked as company or team. The agent returns `acceptance: [{id, met, note}]`; a missing verdict shows as not met with "the agent returned no verdict". The rules hash includes the pages, so an edited page means a fresh assessment.
- **PR screen**: the criteria block shows the ticket title, status and *Open in Jira*. Before an assessment it lists the criteria unchecked. Confluence rules link to their page. The rail's *Context of this PR* shows the ticket, the epic (filters the list) and the checked pages with findings first.
- **Demo**: fixtures for the demo tickets (PAY-1201…1203, PAY-1188, WEB-861, WEB-884) and pages (ENG ADRs and guidelines, PAY/WEB/UI team guidelines). `VG_CURSOR_SDK=mock` with *Assess demo PRs with real Cursor* runs the full path.

## Live check on the work Mac
1. Settings → Connections → *Jira and Confluence*: site, email, a token from id.atlassian.com (classic, without scopes) → Test.
2. Settings → Company rules: add your ADR space and label → the page titles appear. Add the team space in a repo's settings → the *Found* column counts pages.
3. Open a PR with a ticket key: the criteria and status show before any assessment. Reassess: each criterion gets a verdict, Confluence pages show in the rules with links.
4. Note: tickets whose criteria live somewhere other than a description section or one field, how long the page bodies are, and whether the company uses `parent` for epics (older projects used an *Epic Link* field).

## Not in phase 3
- Auto-update (the repository is private; postponed).
- Scoped tokens / OAuth, Jira Data Center, Confluence pages by title or page tree.
