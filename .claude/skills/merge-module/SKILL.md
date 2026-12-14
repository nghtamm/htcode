---
name: merge-module
description: Merge a finished module branch into main through a real GitHub PR, keeping every commit and its original timestamps. Use only when the author asks to merge.
---

# merge-module

The author's merge style. GitHub's merge buttons cannot produce it, so never run `gh pr merge` (the `pre-bash` hook blocks it).

Result on `main`: linear history, no merge commit, no squash. Every commit of the branch is kept. Only the subject of the branch's LAST commit gets ` (#N)` appended, where N is the real PR number (so GitHub links it). Author and committer dates stay the original commit time.

## Steps (per branch, in stack order)

1. `git fetch origin`. If the branch is not directly on top of `origin/main` (stacked on a branch that was just merged), rebase it, keeping dates:
   `git rebase --committer-date-is-author-date origin/main <branch>`
   Commits already on main with the same patch (only the subject changed) are dropped automatically. If the parent's patches changed, expect conflicts: resolve them, do not force.
2. Push the branch and open the PR: `git push -u origin <branch>`, then `gh pr create --base main --title "<last commit subject>" --body "<- commit subjects list>"`. N = the number at the end of the returned URL.
3. Amend the last commit's subject, keeping its body and date:
   `git log -1 --format=%B | sed '1s/$/ (#N)/' | GIT_COMMITTER_DATE="$(git log -1 --format=%aI)" git commit --amend --no-verify -F -`
4. `git push --force-with-lease origin <branch>` (the PR head must equal the commit that lands on main).
5. Show the author the full commit list that will land on main, oldest first (`git log --reverse --format='%h %s' origin/main..<branch>`). Wait for an explicit OK.
6. `git push origin <branch>:main` (the server accepts only a fast-forward, so local `main` cannot leak extra commits). GitHub marks the PR as merged. Then sync: `git checkout main && git merge --ff-only origin/main`.
7. Delete the branch: `git push origin --delete <branch>` and `git branch -D <branch>`.

## Rules

- Never rewrite history without keeping dates: any rebase, cherry-pick, amend or filter must set committer date = author date (`--committer-date-is-author-date` or `GIT_COMMITTER_DATE`). Check with `git log --format='%ad | %cd'`.
- Force push only with `--force-with-lease`, and never on `main` without the author's explicit OK.
- Harness-only or docs-only changes: commit straight to `main` only when the author says so.
