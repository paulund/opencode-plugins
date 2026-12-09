# OpenCode Plugins

A collection of plugins for [OpenCode](https://opencode.ai), the terminal AI coding agent.

## Plugins

| Plugin | What it does |
| --- | --- |
| [pr-status](./plugins/pr-status) | Shows the current branch's PR in the footer: state, CI result and merge conflicts, with a clickable link. |

## Install

These are local plugins. Clone the repo and point `cli.json` at the plugin you want:

```sh
git clone https://github.com/paulund/opencode-plugins.git ~/Projects/opencode-plugins
ln -s ~/Projects/opencode-plugins/plugins/pr-status ~/.config/opencode/pr-status
```

```json title="~/.config/opencode/cli.json"
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": ["./pr-status"]
}
```

Reload the TUI with `/reload`, or restart it. Each plugin's README lists its own
requirements and commands.
