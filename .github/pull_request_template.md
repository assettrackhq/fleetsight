<!-- Title: the commit subject rule (AGENTS.md, "Commits and pull requests") — one present-tense
     sentence, at most 72 characters. A squash merge takes this title and this description into
     git history, so write them for a reader who has only `git log`. -->

## Why

<!-- The problem, or the step of a plan this answers. A link to the plan or the issue goes here. -->

## What changes

<!-- What a reviewer cannot see quickly in the diff: the approach, the alternative rejected and why,
     anything that moves data, the contract or an install's configuration. -->

## Not covered

<!-- What is left out on purpose, and where a reviewer should look hardest. "Nothing" is an answer. -->

<!-- The last paragraph is the squash commit's trailers, and CI refuses a pull request that changes
     code without `Checked:` there: the commands that ran and their result, not "tests pass", or
     `Checked: none` and why. Screenshots for the console go above. `Link:` goes here too, and
     `Fixes: <12-char sha> ("<subject>")` when this repairs a change already merged, however recent.
     Past 1500 changed lines (generated files aside) the size check fails; a change that does not
     split says why in a `Large: <reason>` line here.
     What CI runs: pnpm check, pnpm -r type-check, pnpm -r test, the web build, and the gateway's
     gofmt, go vet and go test when gateway/ changed. -->

Checked:
