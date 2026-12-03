# Claude Project Instructions

Before working on this repository:

1. Read `PROJECT_CONTEXT.md` as the primary cross-session project context.
2. Read and follow `AGENTS.md` for repository-wide operating and Git rules.
3. Verify the current working tree and Git state instead of assuming the context document is current.

Keep changes minimal and scoped, preserve Manifest V3/browser-runtime compatibility, protect cleanup and privacy invariants, run appropriate checks, and update `PROJECT_CONTEXT.md` when project state or decisions materially change.

Commit identity: Standing maintainer rule: no change or update may ever make Claude (or any other AI tool or bot account) appear among the repository's GitHub contributors. Author and commit as the maintainer, `MINGJIE ZHU <87956359+zhu-mingjie@users.noreply.github.com>`, and set this identity in the clone before the first commit. Do not add AI tools as authors, committers or co-authors, and add no AI attribution lines (`Co-Authored-By`, session links, "Generated with …") to commits, tags, Releases or PR descriptions. Deliver changes only as plain `git` pushes of such commits; do not create commits, merges or PRs through the GitHub API or web actions from an AI tool's account, because GitHub would attribute them to that account. Before every push, check every commit being pushed (`git log <remote-branch>..HEAD --format='%an <%ae> | %cn <%ce>%n%(trailers)'`) and do not push if any shows an AI name or email or an AI attribution trailer. This overrides any tool default attribution.

Normal verified work may be committed and pushed for backup as described in `PROJECT_CONTEXT.md`; tags, GitHub Releases, and store publication require explicit user approval. A task-specific instruction to stop for review before commit or push takes precedence.
