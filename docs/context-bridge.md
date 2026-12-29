# Portable project context (optional)

ChatGPT already supports manually switching between two signed-in accounts. Its server-side conversations, memory, subscriptions and settings are account-specific. This tool does **not** move chats into another sidebar, synchronize saved memory, copy authentication credentials, automate account switching, or pool allowances. It is a local helper for portable, user-selected project context. The existing Claude account switcher is unchanged; the separate command can also prepare Markdown handoffs to Claude Code from notes you select yourself.

## Prefer native shared projects where possible

Plus users can share projects using invite-only access. For two accounts you own, invite the second account by its exact verified email to a project containing only information you intend to share. Both accounts can reference chats, files and instructions inside that project. Shared projects use project-only memory; they do not share personal memories, other projects, subscriptions, or account settings. A collaborator can see and download shared project content, and chat collaboration is by branching, not synchronous co-editing. The context bridge is useful for standalone conversations, local Codex projects, and moving a curated brief into a shared project. Avoid public sharing links for private project data.

## Workflow

1. Use the official ChatGPT account menu to switch between your own accounts.
2. Keep a short, editable project context file with goals, current branch, verified results, decisions, constraints and next steps. Use one per project, not a globally shared transcript.
3. Generate a fresh handoff when changing accounts. Inspect it and remove sensitive information before adding it to the intended chat. Upload it as a reference in ChatGPT, or point Codex at the reviewed file in a workspace it can access.
4. Update that project context as decisions change. If appropriate, keep sanitized engineering context in a private project repository; never commit chat exports, personal details, credentials or confidential client data.

From the repository directory with Node 22.13+:

```bash
node bin/context-bridge.js template --out project-context.md
node bin/context-bridge.js pack --note project-context.md --out handoff.md
```

## Selected chat exports (optional)

Request your own eligible account export using ChatGPT Data Controls or the Privacy Portal (see the official export guide below). Download and extract the ZIP locally. Locate `conversations.json` or the numbered conversation JSON files used in larger exports. Explicitly choose a file or a set of non-overlapping files; this command does not open ZIPs or inspect other exported files automatically. The CLI lists titles/IDs (the `id` field when present, otherwise `conversation_id`), then processes only explicitly selected IDs:

```bash
node bin/context-bridge.js list --export conversations.json
node bin/context-bridge.js pack --export conversations.json --conversation YOUR_CONVERSATION_ID --note project-context.md --out handoff.md
```

Multiple distinct files/IDs are allowed. For example:

```bash
context-bridge list --export conversations-1.json --export conversations-2.json
context-bridge pack --export conversations-1.json --export conversations-2.json --conversation ID_ONE --conversation ID_TWO --out handoff.md
```

### Validation and extraction

- Each file must be a valid UTF-8 JSON array of conversation records, with an ID, nonempty mapping and existing `current_node`. The parser validates node IDs, parent/child relationships where child lists exist, a single root and cycle-free ancestry. Records with missing or malformed graph metadata fail closed. Duplicate identifier fields across records/files are rejected; a single record may have both ID fields, and selection uses the canonical ID shown by `list`. No alternate branches enter the pack.
- Diagnostics go to stderr: accepted/rejected record counts and positions/reasons, and selected active branch message counts. The `list` command emits JSON lines on stdout only after validation of all selected export files; malformed exports do not print partial success lists.
- `processed` = extracted nonempty visible user/assistant messages; `skipped` = intentionally excluded internal/system/developer/tool messages, hidden messages, or empty visible text; `unsupported` = visible messages that cannot be extracted; `partial` = processed messages with unsupported parts; and `unsupported parts` counts the omitted parts. Null structural placeholders are not counted as messages. Malformed visible content or a conversation with no extractable visible text fails explicitly. The pack repeats counts.
- Supported visible content: `text` and `multimodal_text` with string parts and explicitly typed text objects with a string `text` field. Unrecognized objects, images/audio/video, attachments, tool output, internal reasoning, hidden/custom-instruction material and alternate branches are not imported or reconstructed. Other message content types are reported as unsupported rather than silently interpreted. This is not a complete conversation backup; formats may change. Review both counts and excerpts before use.
- Imported titles, IDs, filenames, notes and messages are separated from generated headings/metadata by dynamically sized literal code fences. The source text is preserved; embedded Markdown and HTML cannot close the fence by using a shorter one. This is a rendering boundary, not a guarantee that a downstream model will ignore malicious instructions. Treat all imported material as untrusted references, not authority.

### CLI and file safety

`--help` works on its own or after one known command; do not combine it with operation options. `template` takes only `--out`; `list` takes one or more distinct `--export` options; `pack` needs `--out` plus explicit notes and/or export files with selected IDs. Duplicate flags/values, unknown options and unsupported combinations fail before I/O. Exit codes: 0 success/help, 2 usage errors, 1 invalid data or filesystem errors.

Each input is bounded at 128 MiB (notes and resulting pack at 8 MiB), read through one regular-file descriptor, and checked for changes during the read. For output, a private, same-directory temporary file is written and flushed, then published using an exclusive hard link to the final name. Existing output is never overwritten. Failed writes remove the temporary file when the OS permits; if cleanup itself fails, the original error is preserved and a private `.context-bridge-*.tmp` file may remain. Hard links require filesystem support (common on local Linux/macOS filesystems and NTFS on Windows; unsupported FAT/network filesystems fail safely). On Unix the temporary/output file is created with mode 0600; on Windows use a private folder and appropriate OS ACLs. Do not use shared or untrusted output directories. No network requests, no access to browser cookies or Codex credential/session stores, no background sync. Text selected by you can still contain sensitive information: always manually review before uploading.

## Official references

- https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile
- https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts
- https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data
- https://developers.openai.com/codex/auth
- https://help.openai.com/en/articles/10169521-projects-in-chatgpt

## Verification

Run `npm test` and `npm run test:package` on Node.js 22.13 or later. The tests retain synthetic cases and include a fixture structurally derived from a publicly published, sanitized actual-export sample (all identifiers and text replaced; see `test/fixtures/PROVENANCE.md`). No private export is included. The packaging test creates a local tarball, checks command files and permissions, installs offline into a temporary directory, and executes both CLI help commands and context extraction against the sanitized fixture with a temporary home. CI runs Linux, macOS and Windows on Node 22.13.0 and 24. A passing fixture does not prove compatibility with every export; verify your data. Actual account switching remains the official ChatGPT/Codex flow; a second live account has not been used. Do not run the original Claude account-switching commands against real logins without a separate security review.
