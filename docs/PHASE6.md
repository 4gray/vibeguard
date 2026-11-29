# Phase 6: rule suggestions

Phase C of the follow-ups design. VibeGuard suggests changes to the repo's agent rules from what it has already seen. Readiness does not change: a suggestion is only a file change you can apply.

## What it does
- **"Not relevant" on a verdict** (PR screen, warn and fail rows, on hover). This is feedback only. The verdict and readiness stay as they are. Marks are stored per repo and can be undone.
- **Settings → repo → Rule suggestions**. The suggestions are counted locally and for free from the latest assessment of each PR, the "not relevant" marks and the accepted memories:
  - **New rule**: an accepted convention or reviewer memory with at least 2 quotes, or used at least 3 times, that no rule already says (word overlap with the rule titles). *Turn into a rule…* on a memory forces one. The `.mdc` file is written without a model: the memory text and globs, plus the PRs that asked for it.
  - **Sharpen**: a rule flagged in at least 3 PRs, where at least 2 marks (40% of the flags) say "not relevant".
  - **Merge**: two repo rules from different files that say nearly the same thing.
  - **Unused**: a rule with globs that was out of scope in every one of at least 8 assessments. If the rule has a file of its own, removing that file is offered.
- **Write it**: one chat-model run, counted in the budget. The model gets the rule files, the "not relevant" cases or the memory quotes, and replies with JSON `{changes: [{path, content|null}], summary}`. Only rule files inside the repo are accepted (`.cursor/rules/*.mdc`, `AGENTS.md`, `.agents/rules/*.md`). For a Confluence rule the model writes page text to copy instead.
- **Apply to checkout** writes the files into the local clone without committing. A file that changed since the suggestion read it is left alone (`rule-file-changed`). Edit changes the text only, never the file. In the demo the fixtures are never written.

![Rule suggestions](screenshots/rule-suggestions.png)

## Demo
payments-api has 12 older assessments and 4 "not relevant" marks on the DomainError rule. There is also an accepted memory, "Outbox events have a versioned schema", and two new fixture rules: `flags.mdc`, which never applies, and `.agents/rules/tests.md`, which repeats an AGENTS.md line. Together they produce one suggestion of each kind.

## Live check on the work Mac
1. Mark a few warnings "not relevant" on real PRs, then open Rule suggestions: the counts match.
2. *Write it* on a suggestion: the diff is sensible and touches only rule files.
3. *Apply to checkout*: `git status` shows the rule files changed and nothing committed.
