# claude-acc

[![npm](https://img.shields.io/npm/v/@haroonhsa1234/acc-switch)](https://www.npmjs.com/package/@haroonhsa1234/acc-switch)

Switch between your own Claude Code accounts without logging in again.

Unofficial: not made or endorsed by Anthropic.

A switch is global: new sessions in any terminal, VS Code or Cursor use the account you chose. On
macOS, the Claude desktop app switches too.
Your history, settings, skills, plugins and MCP server logins stay the same for every account.

## Install

Needs Node.js 22.13 or later, and Claude Code. Run:

```
npm install -g @haroonhsa1234/acc-switch
```

## Set up

Save the account you are signed in to now, then log in to each of the others once:

```
claude-acc save work
claude-acc add personal
claude-acc add company
```

`add` opens your browser. Check that claude.ai is signed in to the account you want to add.
Your active account does not change while you do this.

## Switch

```
claude-acc                 # choose from a list
claude-acc use personal    # or go straight to one
claude-acc list            # * marks the active account
```

If a session that is already open does not follow within a minute, restart it. To carry on a
conversation with the new account, run `claude --continue` in the same folder.

## Good to know

- **Claude desktop app (macOS only for now):** it has its own login, so it asks you to sign in the
  first time you switch it to each account. After that, switching remembers it until that login
  expires. The app has to close to switch. If it is open, `claude-acc` asks first, then reopens it.
  Use `--desktop` to skip the question, or `--no-desktop` to leave the app alone.
- **Logins still end eventually.** Claude sets an end date for each login. `claude-acc list` warns
  you in the last week. Run `claude-acc add <name>` to renew one.
- **Do not use `/logout`, or sign out in the desktop app, to change accounts.** That cancels the
  login, so the saved copy stops working too. Use `claude-acc use` instead.
- **Shared history:** a conversation you continue is sent to Claude under the account that is
  active at the time, including work conversations continued on a personal account.
- **Where logins are kept:** in the macOS Keychain, or on Windows and Linux in `.claude-acc` in
  your home folder, in files only you can read. Claude Code keeps its own login the same way. Desktop app logins
  are kept in `.claude-acc` too, still encrypted by the app.
- **After a Claude Code update:** this tool relies on how Claude Code stores its login, which is
  not a public interface. It was tested with version 2.1.309, and against the data of desktop app 19.9903.1. If switching stops working after an
  update, `claude auth login` always gets you back in.

## Tests

```
npm test
```

The tests use made-up logins and never touch your real one. Run `npm run test:package` to verify a local packed installation and both CLI entry points without publishing.

## Contributing

Please check the package for tampering before you push:

```
npm run scan     # check it now
npm run hooks    # check it automatically before every push from this copy
```

GitHub runs the same check on every push and pull request, together with an antivirus scan. A
release is published only if both pass. If you add a file, or a file needs another part of Node,
update the lists in `scripts/check-package.mjs` and say why in the pull request.

## Optional portable project context

A separate command, `context-bridge`, builds a Markdown handoff from notes and ChatGPT conversations
you choose, for use in another AI tool or account. It never overwrites a file, makes no network
requests, and does not touch your logins or change how `claude-acc` works.

It is not in npm release 0.1.0. Until a newer release includes it, run it from a copy of this
repository:

```
node bin/context-bridge.js template --out project-context.md
node bin/context-bridge.js pack --note project-context.md --out handoff.md
```

Treat everything it imports as untrusted reference material, and read the result before you share
it. See [the context bridge guide](docs/context-bridge.md) for export formats, limits and
troubleshooting.
