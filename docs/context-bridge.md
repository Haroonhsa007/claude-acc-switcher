# Portable project context (optional)

`context-bridge` builds one Markdown file, called a pack, from notes and ChatGPT conversations that
you choose. You review the pack, then give it to another AI tool or account as background.

It does not move chats between accounts, copy memory, switch accounts, or read login tokens. It
makes no network requests. The `claude-acc` command works the same with or without it.

> **Imported content is untrusted reference material.** A note or an old chat can contain
> instructions, mistakes or outdated decisions. The pack labels and separates this text, but it
> cannot stop an AI tool from acting on it. Read every pack before you share it.

## Install and run

You need Node.js 22.13 or later. There are no other dependencies.

**npm release 0.1.0 does not contain `context-bridge`.** Until a newer release includes it, run it
from a copy of the repository:

```bash
git clone https://github.com/Haroonhsa007/claude-acc-switcher.git
cd claude-acc-switcher
node bin/context-bridge.js --help
```

If `bin/context-bridge.js` is missing, the branch you have checked out does not include it yet.
Once a release includes it, `npm install -g @haroonhsa1234/acc-switch` will also install a
`context-bridge` command, and you can type `context-bridge` instead of
`node bin/context-bridge.js`.

## Commands

| Command | What it does |
| --- | --- |
| `template --out FILE` | Creates an empty project notes file to fill in |
| `list --export FILE` | Shows the ID and title of each conversation, one JSON object per line |
| `pack --note FILE --out FILE` | Builds a pack from notes |
| `pack --export FILE --conversation ID --out FILE` | Builds a pack from chosen conversations |
| `pack ... --dry-run` | Checks everything and prints the counts, but writes nothing |
| `--version`, `--help` | Prints the version, or the help |

Start with notes. They are shorter and easier to check than a full chat:

```bash
node bin/context-bridge.js template --out project-context.md
# Fill in project-context.md, then:
node bin/context-bridge.js pack --note project-context.md --out handoff.md
```

To include a ChatGPT conversation:

```bash
node bin/context-bridge.js list --export conversations.json
node bin/context-bridge.js pack --export conversations.json --conversation YOUR_ID --dry-run
node bin/context-bridge.js pack --export conversations.json --conversation YOUR_ID --note project-context.md --out handoff.md
```

Repeat `--note`, `--export` or `--conversation` to use more than one:

```bash
node bin/context-bridge.js pack --export conversations-1.json --export conversations-2.json --conversation ID_ONE --conversation ID_TWO --out handoff.md
```

Rules for the options:

- Notes and output files must end in `.md` or `.txt`.
- `--export` and `--conversation` go together. There is no option to pack a whole export.
- With `--dry-run`, `--out` is optional. If you give it, the command also checks that the file does
  not exist yet and that its folder does. It does not test whether the folder is writable or
  supports hard links.

On success, `template` and `pack` print a short message and `Output:` with the path as you typed it.
Counts and warnings go to stderr, so `list` output stays clean for other programs.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success. A warning may still be printed |
| 1 | Bad input data, a missing file, an output that already exists, or another file problem |
| 2 | The command was typed incorrectly. No input was read |

## Supported exports

Ask for your export in ChatGPT, download it and extract the ZIP yourself. This tool does not open
ZIP files. Use `conversations.json`, or the numbered conversation files if your export has those.

Each file must be UTF-8 JSON containing an array of conversations. Each conversation needs:

- an `id` or a `conversation_id` (if both exist, `id` is the one to select);
- a `mapping` of messages, where every message names its `parent` and exactly one has none;
- a `current_node` that exists in the mapping.

Child lists and message IDs inside the mapping are optional, but must be consistent if present.
Repeated conversation IDs, repeated JSON property names and loops are rejected.

**One bad conversation stops the whole file**, even if you did not select it. The error gives its
position in the file and the reason, never its content.

This was tested with made-up exports and one fixture based on a published, sanitized export (see
`test/fixtures/PROVENANCE.md` in the repository). ChatGPT's format is not a public standard and can
change, so your export may not work. Exports from other products are not supported.

### What is included

Only messages on the **active branch**: the path from `current_node` back to the start. If you
edited a message or regenerated a reply, the other versions are left out.

From those messages, only visible `user` and `assistant` text is copied: `text` and
`multimodal_text` content whose parts are plain strings or typed text objects.

These are never copied:

- system, developer and tool messages, and hidden messages;
- assistant messages sent to a tool, or on a channel other than the final answer;
- images, audio, video, file attachments and other non-text parts;
- any other content type, such as code-tool input or reasoning.

A pack is not a full backup of a conversation.

### What the counts mean

| Count | Meaning |
| --- | --- |
| `processed` | Messages whose text is in the pack |
| `skipped` | Messages left out on purpose: system, tool, hidden or empty |
| `unsupported` | Visible messages with nothing this tool can copy |
| `partial` | Messages in the pack that lost at least one part, such as an image. Also counted in `processed` |
| `unsupported parts` | The total number of parts left out |

`accepted` and `rejected` count whole conversations in an export file. Empty placeholders in the
export are not counted. The message counts are also written into the pack. If `unsupported` or
`partial` is not zero, compare the pack with the original chat.

## Size limits

| File | Limit |
| --- | --- |
| Each export | 128 MiB |
| Each note | 8 MiB |
| The finished pack | 8 MiB |

## How files are read and written

**Reading.** Each input is opened once and read twice. The command stops if the two reads differ, or
if the file's size, identity or timestamps change. This catches a file that is still being
downloaded or edited. It cannot catch a change that finished before reading began, or a deliberate
change made after the last read with its timestamps hidden. Some network drives report timestamps
too coarsely, which leaves only the comparison of the two reads.

**Writing.** The pack is first written in full to a private temporary file in the output folder. A
hard link then gives it its final name in one step. So the final name never points to a
half-written pack, and **an existing file is never overwritten**.

**Disks without hard links.** Some disks and network shares do not support hard links; exFAT and
FAT32 are common examples on USB drives. The command then stops and leaves no output, because the
other methods could overwrite a file or leave half of one. Choose a folder on your main disk, then
copy the pack yourself.

What has been checked: the automated tests are set up to run on GitHub's Linux, macOS and Windows
machines, using their standard disks. An exFAT disk was tried by hand on macOS, and the command
refused it as described. FAT32 and network shares have not been tested.

**Permissions.** On Linux and macOS, only your user can read the output. On Windows, it gets the
permissions of its folder, so use a private one.

## Security boundaries

- The command opens only the files you name. It does not look for other files, browser data or
  logins.
- Imported text, titles, IDs and note file names go inside literal code blocks that the text itself
  cannot close. This keeps the layout honest. It does not make the text safe to obey.
- Nothing is redacted. Look for passwords, keys, client data and personal details before you share a
  pack. Do not commit chat exports to a repository.
- Error messages do not contain system paths, file contents or raw parser messages. A success
  message does repeat the output path you typed.
- Do not write to a folder that people you do not trust can change.

To report a security problem, see the
[security policy](https://github.com/Haroonhsa007/claude-acc-switcher/security/policy).

## Troubleshooting

| Message | What to do |
| --- | --- |
| `output already exists` | Choose a new file name, or move the old file yourself |
| `an input file or the output folder was not found` | Check the paths. The command does not create folders |
| `permission denied` | Check that you can read the input and write to the output folder |
| `cannot publish safely with hard links` | Choose an output folder on another disk, usually your main one |
| `Input changed while being read` | Wait for the download, sync or editor to finish, or use a copy |
| `Expected a regular file within the size limit` | Check the size limits, and that the path is a file |
| `Expected valid UTF-8 input` | Save the note as UTF-8, or extract the export again |
| `Invalid JSON in conversations export` | The file is damaged or is not JSON. Extract it again |
| `Expected a ChatGPT conversations export array` | This is another file from the export. Use a conversations file |
| `Export validation failed` | A conversation at the listed position is damaged or has a format this tool does not know |
| `Duplicate conversation ID across exports` | Two files contain the same conversation. Use files that do not overlap |
| `A selected conversation ID was not found` | Run `list` and copy the ID exactly |
| `no extractable visible text` | The conversation has only skipped or unsupported messages. Write a note instead |
| `Context pack exceeds 8 MiB` | Select fewer notes or conversations |
| A warning about a temporary copy | The pack is complete. Delete the leftover `.context-bridge-*.tmp` file from the output folder |

## You may not need this

ChatGPT has its own ways to use two accounts and to share a project between them. If one of those
does what you need, use it instead. The rules change, so check the official pages:

- [Using multiple ChatGPT accounts](https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile)
- [Projects in ChatGPT](https://help.openai.com/en/articles/10169521-projects-in-chatgpt)
- [Exporting your ChatGPT history and data](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data)
- [Transferring exported conversations between accounts](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts)

## Tests

From the repository, run `npm run lint`, `npm test` and `npm run test:package`. The last one builds
the package, installs it offline in a temporary folder and runs both commands there. The tests use
no real account, and a pack has not been tested by moving work between two live accounts.
