# replay

A scripted agent program. `replay` answers prompts from a scripted scenario: it picks the
matching entry, edits files, runs commands, and returns a result checked against a JSON Schema.
It gives the same answers every time and needs no account or tokens, so tests and tutorials
can use it in place of a real agent. It knows nothing about the program that calls it.

## Setup

Install Node 26 or later (`.nvmrc`), then the dependencies:

```sh
npm ci
```

Install the pre-commit hooks:

```sh
"${ROOST_DIR}/tools/bin/repo-setup"
```

## The command line

```
replay [--script <file>] [--session-id <id> | --resume <id>]
       [--interactive] [--schema <file>] [--result <file>]   < prompt
replay capacity [--script <file>]
replay reset [--script <file>]
```

- The prompt arrives on stdin. A session is headless unless `--interactive` is given.
- `--result <file>` is where the result goes, in both modes. Without it, a headless session
  prints the result to stdout.
- `--schema <file>` is a JSON Schema that the result must pass.
- `--session-id <id>` records the session under that id, and `--resume <id>` continues it.
  The two options are exclusive.

Exit codes:

| Code  | When                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------ |
| `0`   | The result is written, or `capacity` or `reset` ran.                                                                     |
| `1`   | The session failed: no entry matched, an effect failed, no result, a result failed its schema, or an unknown session id. |
| `2`   | A bad command line or a bad script.                                                                                      |
| other | The code that an `exit` turn names.                                                                                      |

## Finding the script

A **script** is one YAML file that describes one scenario, for example one flow test or one
tutorial chapter. `replay` reads the script that the `REPLAY_SCRIPT` environment variable names.
`--script <file>` overrides it. A caller passes its environment through to `replay` and does
not need to know about scripts. Every `replay` run of a scenario reads the same script and
picks its own entry.

## The script format

`replay` reads a script with the `yaml` library and checks it with `ajv` against
[`schema/script.schema.json`](schema/script.schema.json). If the script fails the schema,
`replay` prints ajv's error paths and exits `2` before it carries out any effect. The schema
refuses unknown keys.

```yaml
capacity: { available: false, resets_at: '2026-12-01T10:00:00Z' } # optional
entries:
  - match: 'implement (?<id>S-\d+)'
    times: 1 # optional, default 1
    turns:
      - say: 'Implementing {{id}}.'
      - write: { path: src/a.js, content: "export const a = 1;\n" }
      - write: { path: src/b.js, from: b.js } # an asset
      - run: [git, commit, -am, 'feat: a ({{id}})']
        expect: 0
      - ask: # interactive sessions only
          question: 'Approve the story cut?'
          choices:
            yes: [{ result: { outcome: success } }]
            change: [{ say: 'Changing it.' }]
      - exit: 3
      - result: { outcome: success }
```

- An **entry** answers prompts that its `match` regular expression (JavaScript syntax) matches.
  `replay` tests it against the whole prompt. An entry answers `times` prompts (default 1).
- A **turn** is one step of an entry. Each turn has exactly one of these keys:
  - `say: <text>` prints a message.
  - `write: { path, content }` or `write: { path, from }` creates or replaces a whole file in
    the working directory. `content` and `from` are exclusive.
  - `run: [argv…]` runs a command with no shell. `expect` (default `0`) is the exit code the
    command must end with.
  - `ask: { question, choices }` asks a question in an interactive session and runs the turns
    of the chosen answer.
  - `exit: <code>` ends the session with that exit code and no result.
  - `result: <object>` is the result that the session returns.
- An **asset** is a file beside the script, named by a path relative to the script's
  directory. `write.from` copies an asset byte for byte. If a `write.from` asset does not
  exist, `replay` exits `2` when it loads the script.
- Every string in a turn goes through Mustache, with HTML escaping off. The variables are the
  named groups of the entry's `match`, and `script_dir`, the absolute directory of the script.
  A `run` argument names an asset as `{{script_dir}}/<file>`.

## `replay capacity`

`replay capacity` prints one JSON object to stdout and exits `0`:

```json
{ "available": true, "resets_at": null, "message": null }
```

- `available` is `true` when the script loads and passes its schema.
- `available` is `false` when there is no valid script: `REPLAY_SCRIPT` is not set, the file is
  missing, or the script fails its schema. `message` names the cause.
- If the script has a top-level `capacity`, `replay capacity` reports it. `resets_at` and
  `message` are `null` when the script's `capacity` does not set them.

## Development

```sh
npm test
```

The tests use `node:test`. Pre-commit hooks (secret scanning, formatting, file hygiene,
commit-message checks) come from [shared-config](https://github.com/roost-cc/shared-config). The
pre-push hook runs `npm ci && npm test`.
