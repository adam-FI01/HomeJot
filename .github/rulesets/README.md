# Branch rulesets

The rules that protect `main` and `qa`, kept here so they can be restored or
copied. To apply one: **Settings › Rules › Rulesets › New ruleset › Import a
ruleset**, pick the file, then **Create**. Or with the GitHub CLI (needs admin):

```sh
gh api -X POST repos/adam-FI01/homejot/rulesets --input .github/rulesets/protect-main.json
gh api -X POST repos/adam-FI01/homejot/rulesets --input .github/rulesets/protect-qa.json
```

| Branch | Merges by | Required checks |
| --- | --- | --- |
| `qa` | squash, branch up to date | Test and build, image |
| `main` | merge commit, only from `qa` | Source branch is qa, Test and build, image |

Both block deletion and force pushes, and need a pull request.
