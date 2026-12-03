<div align="center">
  <img src="build/icon.png" width="128" height="128" alt="VibeGuard app icon">
  <h1>VibeGuard</h1>
  <p>A macOS desktop app for reviewing Bitbucket Cloud and GitHub.com pull requests.</p>
  <p><a href="#install"><img src="https://img.shields.io/badge/Install_on-macOS-24292f?style=for-the-badge&logo=apple&logoColor=white" alt="Install VibeGuard on macOS"></a></p>
</div>

See which pull requests are ready to merge, what’s blocking them, and which changes raise merge risk. VibeGuard brings pull requests, checks and reviews, Jira tickets, Confluence rules, and a coding agent into one workspace.

## Key features

- **Merge readiness** checks pipeline results, approvals, Bugbot findings, repository rules, and merge conflicts.
- **Explained risk** shows what contributes to each score and how stacked pull requests depend on one another.
- **Agent review and chat** uses Cursor or Codex to check PR changes against your repository’s rules and answer questions about diffs and pipeline logs.
- **Reviewable changes** lets you inspect a proposed patch, select files, and apply the edits to your local checkout.
- **Command palette and Inbox** let you find pull requests, tickets, and branches with ⌘K and track follow-up work.

![VibeGuard in demo mode showing pull request readiness, merge risk, and stacked changes](docs/screenshots/1-pr-list.png)

## Install

Published macOS builds for Apple Silicon and Intel will be available on [GitHub Releases](https://github.com/4gray/vibeguard/releases). You can also [run VibeGuard from source](docs/DEVELOPMENT.md#run-from-source).

VibeGuard opens in **demo mode**, so you can explore it before connecting any accounts.

## Documentation

- [Getting started](docs/GETTING_STARTED.md) covers demo mode, connections, appearance, and diagnostics.
- [Review workflows](docs/WORKFLOWS.md) covers readiness, risk, Cursor changes, follow-ups, and repository health.
- [Development](docs/DEVELOPMENT.md) covers local setup, checks, and project layout.
- [Releasing](docs/RELEASING.md) covers macOS packaging, signing, and notarization.
- [Roadmap](docs/ROADMAP.md) and [product overview](PRODUCT.md) describe the direction of the project.
