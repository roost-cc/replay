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

Install the pre-commit hooks, with [pre-commit](https://pre-commit.com):

```sh
pre-commit install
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
  The two options are exclusive. [Sessions and resume](#sessions-and-resume) says more.

Exit codes:

| Code  | When                                                                                                                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | The result is written, or `capacity` or `reset` ran.                                                                                                                                                                                     |
| `1`   | The session failed: no entry matched, an effect failed, no result, a result failed its schema, an unknown session id, or a file step failed (for example `EACCES` in the state directory). `replay` prints one `replay: <message>` line. |
| `2`   | A bad command line or a bad script.                                                                                                                                                                                                      |
| other | The code that an `exit` turn names.                                                                                                                                                                                                      |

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
    of the chosen answer. [Interactive sessions](#interactive-sessions) says more.
  - `exit: <code>` ends the session with that exit code and no result.
  - `result: <object>` is the result that the session returns.
- An **asset** is a file beside the script. [Effects](#effects) says how `write` and `run` use
  assets.
- Every string in a turn goes through Mustache, with HTML escaping off. The variables are the
  named groups of the entry's `match`, and `script_dir`, the absolute directory of the script.
  A `run` argument names an asset as `{{script_dir}}/<file>`. For example, with
  `match: 'implement (?<id>S-\d+)'` and the prompt `implement S-7`, the text
  `'Implementing {{id}} & more.'` becomes `Implementing S-7 & more.`. If Mustache cannot parse
  a string (for example `'{{id'`), `replay` exits `2` when it loads the script.
- In a headless session, `say` prints its text to stderr, so a test log shows what the scripted
  agent said. stdout carries only the result.

## Effects

`replay` carries out an entry's effects in order, in its own working directory: the directory
that its caller starts it in.

- **`write: { path, content }`** creates or replaces the whole file at `path`, with `content`.
  **`write: { path, from }`** does the same with a copy of an asset. `path` is relative to the
  working directory, and `replay` creates the parent directories it needs. If `path` is
  absolute, or leaves the working directory as text (`../x`) or through a symbolic link,
  `replay` exits `2`.
- **`run: [argv…]`** runs a command with no shell, in the working directory and with
  `replay`'s own environment. The command gets no stdin, and `replay` keeps its output off its
  own stdout. An argument such as `$HOME` reaches the command as that literal text. A pipe or a
  redirect needs an explicit shell: `[sh, -c, "sort a.txt | uniq > b.txt"]`.
- **`expect`** (default `0`) is the exit code that a `run` command must end with. If the
  command ends with another code, or cannot start, `replay` prints the command and the last 20
  lines of its stderr, and exits `1`.

A commit is a `run` of `git`, and a call to another program is a `run` of that program:

```yaml
- write: { path: src/a.js, content: "export const a = 1;\n" }
- run: [git, add, .]
- run: [git, commit, -m, 'feat: a']
```

**Assets.** An asset is a file beside the script, named by a path relative to the script's
directory.

- `write.from` copies an asset into the working directory byte for byte. Mustache does not
  render the asset's content.
- A `run` argument names an asset as `{{script_dir}}/<file>`. For example, a patch beside the
  script is applied with `run: [patch, -p1, -i, '{{script_dir}}/fix.patch']`, and no patch file
  is left in the working directory.
- A `write.from` asset must be a regular file inside the script's directory. If it does not
  exist, is a directory, or its path is absolute or leaves the directory as text or through a
  symbolic link, `replay` exits `2` when it loads the script, before any effect. A `from`
  that holds a match variable (`from: '{{id}}.js'`) names its asset only when it is rendered,
  so `replay` checks that asset when the `write` runs, and exits `2` there. A path
  inside a `run` argument is only text to `replay`, so the command that reads it reports a
  missing file.

## Matching a prompt to an entry

1. `replay` reads the prompt from stdin to its end.
2. It tests each entry's `match` against the whole prompt, in file order.
3. It picks the first entry that matches and still has a use left, and claims one use of it.
   An entry has `times` uses (default 1).
4. If no entry matches, or every entry that matches is used up, `replay` exits `1` and names
   the prompt's first line: `replay: no entry matches the prompt: <first line>`.

So two prompts that match one pattern get the first and then the second entry with that
pattern, and an entry with `times: 2` answers both.

A session spends its use only when it gets to its first turn. If it cannot start, `replay`
gives the use back before it exits. For example, an entry with an `ask` in a headless session,
`--interactive` with no terminal, a `--session-id` whose record `replay` cannot create, or a
`--resume` of a session that has its result, whose record `replay` cannot replace. `replay`
gives the use back by removing its use file. If it also cannot remove that file, the use stays
spent.

## State

The used-up counts and the [session records](#sessions-and-resume) last across `replay` runs,
in a **state directory**:

- `$REPLAY_STATE` when it is set;
- else `$XDG_STATE_HOME/replay/`;
- else `~/.local/state/replay/`.

Under it, each script has its own directory, named by the SHA-256 of the script's real absolute
path. A test sets `REPLAY_STATE` to a new temporary directory, so every test starts fresh.

`replay` claims use `n` of entry `i` by creating the file `uses/<i>.<n>` in the script's
directory, with an exclusive create (the create fails when the file is already there). The run
that creates the file has the use. A run that finds the file already there tries the next use,
then the next entry. So several `replay` runs that start at the same moment never get the same
use, and `replay` needs no lock.

## `replay reset`

`replay reset [--script <file>]` removes the script's state directory and exits `0`. The
entries then answer again from the first one. A tutorial chapter's setup runs it, so that a
reader can do the chapter again.

## The result

1. An entry ends with a `result:` turn. The turn holds the object to return, rendered as above.
2. With `--schema <file>`, `replay` checks the result with `ajv` before it writes anything. It
   uses the JSON Schema draft that the schema's `$schema` names: 2020-12, 2019-09, draft-07,
   draft-06 or draft-04, with `http` or `https` and with or without the final `#`. A schema
   with no `$schema` uses draft-07. A `--schema` file that cannot be read or compiled, or whose
   `$schema` names another draft or another id, exits `2` before any entry is picked.
3. A valid result is written as one line of JSON to `--result <file>`, or to stdout when there
   is no `--result`, and `replay` exits `0`. `replay` writes the file to a temporary name and
   then renames it, so a reader never sees half a result.
4. A result that fails the schema is not written. `replay` prints ajv's error paths and exits
   `1`.
5. If an entry's turns end with no `result`, `replay` exits `1`.

## Interactive sessions

With `--interactive`, `replay` talks on the terminal: it prints `say` messages, asks questions
and branches on the answers. A tutorial uses it to show what an agent says and asks.

- **The terminal.** The prompt still arrives on stdin. `replay` reads stdin to its end, then
  opens `/dev/tty`, the process's terminal, for its messages and questions. If the process has
  no terminal, `replay` exits `1`. `--result <file>` is where the result goes; without it, the
  result goes to stdout.
- **`say: <text>`** prints the text on the terminal. In a headless session it goes to stderr.
- **`ask: { question, choices }`**:
  1. `replay` prints the question and the answers it accepts, the keys of `choices`:
     `Approve the story cut? [yes/change]`.
  2. It reads one line from the terminal. If the line, without its outer spaces, is not a
     choice, it prints `Answer one of: yes, change` and reads again.
  3. It runs the turns of the chosen answer's branch. A branch can hold any turn, also another
     `ask`, an `exit` or a `result`.
  4. If the branch ends with no `result` and no `exit`, `replay` goes on with the turns after
     the `ask`.
- Mustache renders the question, and each turn of a branch when it runs. The answers are keys,
  and are not rendered.
- **Headless.** An entry that holds an `ask`, at any depth, cannot run headless: `replay` exits
  `2` before it runs the entry's first turn, and names the `ask`'s path in the script.
- There is no answers file and no free-text answer. A test of an interactive session runs
  `replay` under a pseudo-terminal and types the answers into it
  ([`test/interactive-pty.test.js`](test/interactive-pty.test.js) uses `node-pty`).

A session with `--session-id` records each answer, so a resume takes the same branch and does
not ask again. If an `exit` turn in a branch ends the session, `replay --resume <id>
--interactive` goes on in that branch, after the `exit`:

```yaml
entries:
  - match: 'refine (?<id>F-\d+)'
    turns:
      - say: 'Refining {{id}}.'
      - ask:
          question: 'Approve the cut of {{id}}?'
          choices:
            yes: [{ result: { outcome: success } }]
            change:
              - say: 'Changing it.'
              - exit: 3 # `replay --interactive --session-id s1` exits 3 here
              - say: 'Changed.' # `replay --interactive --resume s1` goes on here
      - result: { outcome: changed }
```

## Sessions and resume

A caller can continue an interrupted session in the same session, and a test can interrupt one
on purpose.

1. **`--session-id <id>`** starts a new session under that id; the caller chooses the id. An
   id is a letter or a digit, then letters, digits, `.`, `_` and `-` (a UUID fits). Another id
   exits `2`. If the id already has a record, finished or not, `replay` exits `1` and leaves
   that record as it is. Of two runs that start with one id at the same moment, one exits `1`.
2. `replay` records the session in `sessions/<id>.json`, in the script's state directory. The
   record holds the entry's index, the named groups of its `match`, the finished turns, the
   answer chosen at each `ask`, and the result once the session has one. `replay` replaces the
   file whole after each turn: it writes a temporary file and renames it.
3. Each turn has a **path** in the record: its index in the entry's `turns`, and inside an
   `ask` branch, `<ask index>/<answer>/<index>` (for example `4/change/0`).
4. **`--resume <id>`** of a session with no result continues that session. It does not match
   again and does not read the prompt on stdin, so it claims no use. It skips every finished
   turn and runs the rest, so no effect happens twice. A turn that was running when the session
   ended (for example, the process was killed) runs again. At an `ask` that has an answer in the
   record, it takes that answer and does not ask again.
5. **`--resume <id>`** of a session that has its result answers a new prompt, as
   `claude --resume` does. `replay` reads the prompt on stdin and picks an entry as
   [Matching a prompt to an entry](#matching-a-prompt-to-an-entry) says, so it claims one use.
   Under the same id, it replaces the session's record with a new record of that entry, and runs
   the entry from its first turn. If no entry matches, `replay` exits `1` and leaves the record
   as it is.
6. `--resume` of an id that has no record exits `1`. So does a record that `replay` cannot
   read, that is not a session record, or that names an entry, a turn or an answer that the
   script does not have.

**One caller at a time.** One session id serves one caller at a time: a new `--session-id`
session (rule 1), a `--resume` of a session with no result (rule 4), and a `--resume` of a
session that has its result (rule 5). `replay` takes no lock on a session. If two runs use one
id at the same moment and one of them is a `--resume`, both can run the same turns, and the
record holds the turns of the run that wrote it last. The caller makes sure that this does not
happen.

Without `--session-id`, `replay` records no session, and the session cannot be resumed.

**The `exit` turn.** `exit: <code>` ends the session at that turn with that exit code and no
result. `replay` records the turn as finished before it exits, so a resume goes on after it. A
test uses it to make a crash, then checks that its caller resumes the same session:

```yaml
entries:
  - match: 'implement (?<id>S-\d+)'
    turns:
      - run: [git, commit, --allow-empty, -m, 'wip ({{id}})']
      - exit: 3 # `replay --session-id s1` exits 3 here
      - result: { outcome: success } # `replay --resume s1` goes on here
```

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
npm ci
npm test
```

The tests need these public tools: `node` (the version in `.nvmrc`) and `npm`, with access to the
npm registry, and `git`, `sh` and `setsid` (util-linux), which some tests start as child
processes.

`npm test` runs `npm run test:unit`, the one test tier. It runs `test/*.test.js` with `node:test`
and coverage on, and writes a JUnit report, `reports/unit.xml`, and an LCOV coverage report,
`reports/unit.lcov`.

This repo's `.ci-cd.json` declares `test:unit` as its `unit` stage. The ci-cd tool's `bin/ci gate`
can run it, but it is optional: the script needs only the tools above.

The pre-commit hooks (secret scanning, formatting, file hygiene, commit-message checks) are in
`.pre-commit-config.yaml`, and their scripts and settings are under `.rrepo-shared/`. The pre-push
hook runs `npm ci && npm test`.
