# pi-move

[![npm](https://img.shields.io/npm/v/@k3_2o/pi-move)](https://www.npmjs.com/package/@k3_2o/pi-move)

Pi extension with two commands:

- **`/cd`** switches to a fresh session in any directory, no quitting.
- **`/move`** relocates the *current* session to another directory: same session,
  same history, new home.

## /cd: switch directory, fresh session

Type `/cd`, tab to autocomplete, Enter: a fresh empty session opens in that
directory. Pi offers to create missing directories.

`/cd ..` goes up; `/cd -` toggles back to the last directory, like the shell.

## /move: relocate this session

`/move` moves the current session to another directory, keeping its id and full
history. Settings, AGENTS.md, MCP servers, skills, themes, and project trust
reload from the new directory.

Usage matches `/cd`, including `..` and `-`. Useful when a project moved, when
hopping between worktrees, or to fix a session that started in the wrong
directory.

The original file is only removed once the new one is live. Moved sessions carry
a `pi-move` record, so the empty-session reaper never deletes them.

## Shell-follow (optional)

Make your shell follow the session. Pi writes the session's directory to
`~/.pi/agent/exit-cwd` on quit, deletes it on start; the wrapper `cd`s to it
after pi exits.

bash/zsh — in `~/.bashrc` or `~/.zshrc`:

```bash
pi() {
  command pi "$@"
  local f="$HOME/.pi/agent/exit-cwd"
  [ -f "$f" ] && cd "$(cat "$f")"
}
```

fish — in `~/.config/fish/config.fish`:

```fish
function pi
    command pi $argv
    set -f f $HOME/.pi/agent/exit-cwd
    test -f $f; and cd (cat $f)
end
```

Restart your shell after adding. Missing directory: shell stays put. Two pi
instances: last quit wins.

## Install

Requires Pi 1.0.1+.

```bash
pi install npm:@k3_2o/pi-move
# or
pi install git:github.com/k3-2o/pi-move
# or manually
git clone https://github.com/k3-2o/pi-move ~/.pi/agent/extensions/pi-move
```

## Development

```bash
just check    # typecheck + tests + lint + format-check
just bench    # suggestion-latency and relocation-throughput micro-benchmarks
```

## License

MIT