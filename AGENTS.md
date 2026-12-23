# Repository AI Instructions

`PROJECT_CONTEXT.md` is this repository's primary source of project context across AI tools and development sessions. Read it before planning or changing the project, and update it when architecture, workflow, decisions, status, risks, or next steps materially change.

- Inspect the real working tree, current branch, remotes, uncommitted changes, and unpushed commits before editing or performing Git operations.
- Preserve user work and stay within scope. Do not modify unrelated business code or combine unrelated changes.
- Follow Manifest V3 constraints, keep permissions minimal, store service-worker state outside globals, preserve cleanup paths, keep all locale catalogs aligned, and keep runtime bundles browser-only.
- Never commit secrets, credentials, private keys, personal local paths, dependencies, or unnecessary generated artifacts.
- Run checks proportional to the change and report only validation actually performed.
- Standing maintainer rule: no change or update may ever make Claude (or any other AI tool or bot account) appear among the repository's GitHub contributors. Commit and publish in the maintainer's name through the maintainer's connected GitHub account (`zhu-mingjie`), even when an AI tool does the work: use that account's own commit identity, currently its display name and GitHub noreply address `MZ <87956359+zhu-mingjie@users.noreply.github.com>`, and set it in the clone before the first commit. This is not a fixed personal name; if the account's display name or noreply address changes, follow the account. Do not add AI tools as authors, committers or co-authors, and add no AI attribution lines (`Co-Authored-By`, session links, "Generated with …") to commits, tags, Releases or PR descriptions. This includes lines that a tool adds by default, such as `Co-authored-by: Codex <noreply@openai.com>`. Do not create commits, merges, tags, Releases or PRs through an AI tool's own GitHub account or app identity, because GitHub would attribute them to it. Before every push, check every commit being pushed (`git log <remote-branch>..HEAD --format='%an <%ae> | %cn <%ce>%n%(trailers)'`) and do not push if any shows an AI name or email or an AI attribution trailer. This overrides any tool default attribution.
- Write everything in the GitHub repository in English: files and documentation, code comments, commit messages, tags, Release notes and PR text. Non-English text is allowed only where the product or its tests need it (locale catalogs, language names, test data for non-Latin text). Conversation with the maintainer outside the repository may use the maintainer's language.
- For meaningful completed and verified work, normally create a scoped commit and push `main` for backup. Do not create a tag, GitHub Release, store submission, or other release without explicit user approval.
- Do not delete tags or Releases without explicit authorization; other destructive Git/GitHub operations are covered in the safety section below.
- In a ChatGPT project mirror, files under `sources/` are read-only synchronized reference material and may be replaced later.

If repository evidence conflicts with this file, do not guess: record the conflict in `PROJECT_CONTEXT.md` and ask when the choice would materially affect the result.

## GitHub Operations and Safety

This project uses GitHub for code hosting and version management. Follow these principles during development tasks:

1. **Normal development is not restricted**

   - Code editing, testing, Git status checks, diffs, and the commits, pushes and pull requests a task needs may proceed normally.
   - Do not sacrifice normal development efficiency just to reduce GitHub API calls.

2. **Avoid unnecessary GitHub API requests**

   - Prefer local Git information for anything that can be done locally.
   - Do not repeatedly poll the GitHub API for the same information.
   - Avoid unnecessary concurrent requests, repeated queries and bulk operations.
   - When many GitHub API write requests are needed, send them one at a time, at least 1 second apart.

3. **Follow GitHub's official limits**

   - Follow GitHub API rate limits, the Acceptable Use Policies and related terms.
   - If an API rate limit is hit (for example 403 or 429, confirmed to be rate-limit related), wait for the Retry-After or reset time GitHub returns; do not retry in a loop.
   - Do not bypass GitHub rate limits by switching accounts or tokens, or by any other means.
   - Do not run large-scale automated GitHub operations unrelated to the current development task.

4. **Protect the repository**

   - Without the maintainer's explicit authorization, do not delete the repository, delete remote branches, force-push, rewrite remote commit history, or change repository permissions or security settings.
   - Develop on and push to `main` only. If a special situation needs another branch, first tell the maintainer why and wait for their confirmation.
   - Avoid Git operations that could damage existing code or version history.
   - Get the maintainer's consent before any clearly destructive or irreversible operation.

5. **Completing development tasks comes first**

   - These rules exist to prevent abnormal automated behavior, not to obstruct normal software development.
   - Reasonable, low-frequency Git and GitHub operations in everyday development need no extra approval or waiting.

These rules apply to all development tasks in this project.

They apply together with the rules above and those in `PROJECT_CONTEXT.md` and `RELEASING.md`: commits, pushes and pull requests needed for normal development need no extra approval; tags, Releases and store submissions still require explicit authorization as before. The spacing between bulk GitHub API write requests does not apply to everyday local editing, testing or ordinary Git commands.
