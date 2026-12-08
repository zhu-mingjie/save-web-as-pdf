# Claude Project Instructions

Before working on this repository:

1. Read `PROJECT_CONTEXT.md` as the primary cross-session project context.
2. Read and follow `AGENTS.md` for repository-wide operating and Git rules.
3. Verify the current working tree and Git state instead of assuming the context document is current.

Keep changes minimal and scoped, preserve Manifest V3/browser-runtime compatibility, protect cleanup and privacy invariants, run appropriate checks, and update `PROJECT_CONTEXT.md` when project state or decisions materially change.

Commit identity: Standing maintainer rule: no change or update may ever make Claude (or any other AI tool or bot account) appear among the repository's GitHub contributors. Commit and publish in the maintainer's name through the maintainer's connected GitHub account (`zhu-mingjie`), even when an AI tool does the work: use that account's own commit identity, currently its display name and GitHub noreply address `MZ <87956359+zhu-mingjie@users.noreply.github.com>`, and set it in the clone before the first commit. This is not a fixed personal name; if the account's display name or noreply address changes, follow the account. Do not add AI tools as authors, committers or co-authors, and add no AI attribution lines (`Co-Authored-By`, session links, "Generated with …") to commits, tags, Releases or PR descriptions. Do not create commits, merges, tags, Releases or PRs through an AI tool's own GitHub account or app identity, because GitHub would attribute them to it. Before every push, check every commit being pushed (`git log <remote-branch>..HEAD --format='%an <%ae> | %cn <%ce>%n%(trailers)'`) and do not push if any shows an AI name or email or an AI attribution trailer. This overrides any tool default attribution.

Language: Write everything in the GitHub repository in English: files and documentation, code comments, commit messages, tags, Release notes and PR text. Non-English text is allowed only where the product or its tests need it (locale catalogs, language names, test data for non-Latin text). Conversation with the maintainer outside the repository may use the maintainer's language.

Normal verified work may be committed and pushed for backup as described in `PROJECT_CONTEXT.md`; tags, GitHub Releases, and store publication require explicit user approval. A task-specific instruction to stop for review before commit or push takes precedence.
