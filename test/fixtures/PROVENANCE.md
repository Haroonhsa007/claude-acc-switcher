# ChatGPT account export fixture provenance

`chatgpt-export-derived.json` is structurally derived from TreeTrace's already
sanitized [ChatGPT fixture](https://github.com/TreeTraceTool/TreeTrace/blob/d6c142926acf880a9d4e75d370eb401f4ba722f9/test/fixtures/adapters/chatgpt-conversations.json).
TreeTrace's [provenance](https://github.com/TreeTraceTool/TreeTrace/blob/d6c142926acf880a9d4e75d370eb401f4ba722f9/test/fixtures/adapters/PROVENANCE.md)
identifies a real exported conversation from
[openai-conversations](https://github.com/sanand0/openai-conversations),
`samples/seoul-weather-early-october.json` (MIT). TreeTrace is Apache-2.0;
the applicable license and notice files accompany the fixture.

Further changes here: all node/conversation IDs replaced with deterministic
fictional IDs; title, text, tool output, model labels and timestamps removed
or replaced with test markers; nonessential and private metadata discarded.
The node topology, role/content-type combinations, null root message,
parent/children pointers and relevant export field types remain. The
upstream sanitized fixture has distinct `id` and `conversation_id` values,
so both shapes are represented; selection uses `id` if present.

No private chat export, actual user account identifiers, credentials or real
conversation text are included. This fixture establishes compatibility with
one published sanitized export topology, not every current or future
ChatGPT export. The additional edge cases in the test suite are synthetic.

## Fully synthetic fixtures

The files below were created for this test suite. They are not derived
from any export, real or published, so no third-party notice applies to them.
Every ID, title, message and timestamp is invented, and they contain no names,
email addresses, account identifiers or tokens.

- `synthetic-structures.json`: six valid conversations. They cover records with
  `id` only, `conversation_id` only and both; nodes with and without `id` and
  `children`; string and object text parts; active and inactive branches;
  missing or null optional metadata; unsupported multimodal and future content
  types; a conversation with only empty text; and one with no messages.
- `synthetic-malformed.json`: one valid control record followed by 24 records
  that each contain a structural fault, such as an invalid ID, a missing active
  node, a parent/child inconsistency, a cycle or a second root. The
  `CONTENT-CANARY` marker lets tests prove that diagnostics never repeat input.
- `synthetic-duplicate-ids.json`: conversation IDs repeated across records,
  directly and through the `conversation_id` alias, plus one valid record whose
  two ID fields are equal.

These fixtures describe the structures the parser intends to accept or reject.
They do not prove compatibility with every ChatGPT export.
