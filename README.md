# replay

_One-line description of what this repository is._

## Purpose

Describe what this repository does and why it exists.

## Setup

Clone the repo, then install the pre-commit hooks:

```sh
"${ROOST_DIR}/tools/bin/repo-setup"
```

## Development

Pre-commit hooks (secret scanning, formatting, file hygiene, commit-message
validation) come from [shared-config](https://github.com/roost-cc/shared-config)
and are installed by `tools/bin/repo-setup`. The pre-push hook runs the local
CI gate (`ci gate`), which runs whichever of the fast `{lint, typecheck, test}`
actions this repo declares in its `.ci-cd.json` (and passes cleanly when it
declares none); export `ROOST_DIR` so it can find the `ci-cd` runner.

```sh
# Run all hooks by hand
pre-commit run --all-files

# Run the pre-push CI gate by hand
pre-commit run --hook-stage pre-push --all-files
```
