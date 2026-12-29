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
