# Security policy

This is an unofficial hobby project maintained by one person. It is not made or endorsed by
Anthropic or OpenAI.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| Anything older | No |

Fixes go into a new release. Older releases are not patched.

## Reporting a vulnerability

Please report it privately, not in a public issue or pull request:

1. Open the repository's [Security tab](https://github.com/Haroonhsa007/claude-acc-switcher/security).
2. Choose **Report a vulnerability**. You need a GitHub account.

Say which command and version you used, your operating system, what happens, and how to reproduce
it. Use made-up data. **Never include a real login token, a real chat export or anyone's personal
details.** If a real token has been exposed, sign out of that account first so the token stops
working.

There is no other private contact, no bug bounty and no guaranteed response time. Please allow
reasonable time for a fix before you publish details. If you would like credit, say so in the
report.

## `claude-acc`

What to know before you use it:

- **It stores login tokens on your computer.** On macOS they are in the Keychain. On Windows and
  Linux they are in files in `.claude-acc` in your home folder. Those files are not encrypted. On
  Linux they are created so that only your user can read them. On Windows they rely on the
  permissions of your home folder.
- **A saved token gives access to that account.** Anyone who can run programs as you, or who has
  administrator access or an unencrypted backup of your home folder, may be able to use it.
- **On macOS, a long login is passed to the system `security` program as a command argument.** Other
  programs on the same computer may be able to see it for a moment.
- **It relies on undocumented storage.** How Claude Code and the Claude desktop app keep their logins
  is not a public interface, and an update can change it without notice.

Useful reports include a token shown in output, an error or a log; saved logins that other users
can read; one account's login saved or used as another's; and a login lost or damaged by a switch.

## `context-bridge`

It reads only the notes and exports you name, and writes one new file. It makes no network requests
and does not read login tokens, browser data or the `claude-acc` files.

Useful reports include an existing file being overwritten; hidden, tool or other-branch messages
appearing in a pack; imported text escaping its literal block; file contents or system paths
appearing in an error; and input that makes the command hang or crash.

Known limits:

- **Imported content is untrusted.** The pack labels and fences it, but that cannot stop an AI tool
  from following instructions written inside it.
- **It does not remove secrets.** Anything sensitive in the text you select will be in the pack.
- **It is not protection against someone who can already change files in your folders.** See
  [the guide](docs/context-bridge.md) for the exact file checks and their limits.

## Out of scope

- Vulnerabilities in Claude Code, Claude, ChatGPT, Codex, npm or Node.js. Report those to their
  makers.
- Attacks that need control of your user account or administrator access to begin with.
