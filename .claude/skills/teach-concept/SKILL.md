---
name: teach-concept
description: Write a concept file in docs/learn/ when code is about to touch a new AI/agent concept (function calling, agent loop, tools, hooks, context...). Use BEFORE writing the code for that concept.
---

# teach-concept

Use when code is about to touch an AI/agent concept not yet in `docs/learn/INDEX.md`. Not for UI or boilerplate (Electron, Vite, CSS...).

The notebook is for the author and is written in **Vietnamese** (see the Language rule in `CLAUDE.md`). Keep the template headings below exactly as they are.

## Steps

1. Read `docs/learn/INDEX.md` and make sure the concept is not there yet.
2. Create `docs/learn/<concept>.md` (kebab-case) with the template below, following the writing style below. No em dash / en dash.
3. Add a row to the `docs/learn/INDEX.md` table: STT (increasing), Concept, File, Mốc, Ngày.
4. Ask the author 2-3 self-check questions before moving on.
   - A subagent cannot talk to the author: still write the 2-3 questions into the concept file (section "Câu hỏi tự kiểm tra") for the author to answer later.
   - When the author is in the session (not a subagent), ask the questions directly and wait for the answers before writing more code.

## Writing style

The reader meets the concept for the first time. One note must be enough to understand it and answer its questions, without chat or other notes. Model to follow: `docs/learn/streaming.md`.

- Split `Giải thích ngắn` into numbered `###` parts, one idea each, in the order a newcomer needs: what it is or which problem it solves, a concrete example, how it works, what happens when it goes wrong, why htcode chose this way. End with `### Tóm lại` (about 3 bullets).
- Carry one concrete example through the note, with real values (the `a - b` bug in `sum.js`, a real JSON block, a real command). Show the data first, then explain it.
- Explain every term and name in plain words at first use. Never list names the text has not explained.
- Short sentences, short paragraphs. Use a table for sequences, values and comparisons, a list for steps. No dense paragraph that packs several ideas.
- Give the reason for each rule, best as "without it, this happens".
- `Trong code của mình` follows the path of the data or the order of execution, one full `path:line` per item, saying what happens there. Print every referenced line to check it.
- Length follows the concept (usually 500 to 1000 words). Cut repetition and side details, not the explanation. Point to another note instead of repeating it.
- Every self-check question must be answerable from the note alone.
- When code changes, update the affected part in the same style. Do not append a dense paragraph at the end.

## Concept file template

```markdown
# <Tên concept>

## Keyword để tìm

<English keywords, comma-separated>

## Giải thích ngắn

### 1. <Concept> là gì

<the problem, in plain Vietnamese>

### 2. Một ví dụ

<real values: JSON, command or table>

### 3. <one idea per part, as many parts as needed>

### Tóm lại

- <about 3 bullets>

## Trong code của mình

1. `<path:line>`: <what happens here>. Update once the code is written.

## Tài liệu gốc

<links, official docs first>

## Câu hỏi tự kiểm tra

1. ...
2. ...
3. ...

## Ngày học / mốc

<YYYY-MM-DD, M1>
```
