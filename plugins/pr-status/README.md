# pr-status

Shows the pull request for the current branch in the OpenCode footer.

- The PR number and state: open, draft, merged or closed.
- A CI summary: `✓ CI` when checks pass, `✗ CI` when one fails, `… CI` while they run.
- `⚠ conflict` when GitHub reports a merge conflict with the base branch.
- The badge links to the PR in terminals that support hyperlinks.

It refreshes on first load, when the branch or HEAD commit changes, and after each
completed turn. While CI is running it polls with exponential backoff (15s, 30s,
then every 60s, for about 15 minutes) instead of on a fixed timer.

## Requirements

- OpenCode v2 with TUI plugin support.
- [`gh`](https://cli.github.com) installed and authenticated for the repository
  you work in.
- A terminal with hyperlink support (OSC 8) if you want the link clickable.

## Install

This is a TUI-only plugin, so it goes in `~/.config/opencode/cli.json`:

```json
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": ["./pr-status"]
}
```

The entry is a path relative to `~/.config/opencode`, so link or copy this
directory to `~/.config/opencode/pr-status`:

```sh
ln -s ~/Projects/opencode-plugins/plugins/pr-status ~/.config/opencode/pr-status
```

Reload the TUI with `/reload`, or restart it.

## Commands

- **PR: refresh status** – look the PR up again now.
- **PR: open in browser** – open the PR page.
- **PR: open CI checks** – open the PR's checks page.
