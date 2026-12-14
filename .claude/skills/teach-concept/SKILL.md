---
name: teach-concept
description: Write a concept file in docs/learn/ when code is about to touch a new AI/agent concept (function calling, agent loop, tools, hooks, context...). Use BEFORE writing the code for that concept.
---

# teach-concept

Use when code is about to touch an AI/agent concept not yet in `docs/learn/INDEX.md`. Not for UI or boilerplate (Electron, Vite, CSS...).

The notebook is for the author and is written in **Vietnamese** (see the Language rule in `CLAUDE.md`). Keep the template headings below exactly as they are.

## Steps

1. Read `docs/learn/INDEX.md` and make sure the concept is not there yet.
2. Create `docs/learn/<concept>.md` (kebab-case) with the template below. Keep it short; link the source for depth. No em dash / en dash.
3. Add a row to the `docs/learn/INDEX.md` table: STT (increasing), Concept, File, Mốc, Ngày.
4. Ask the author 2-3 self-check questions before moving on.
   - A subagent cannot talk to the author: still write the 2-3 questions into the concept file (section "Câu hỏi tự kiểm tra") for the author to answer later.
   - When the author is in the session (not a subagent), ask the questions directly and wait for the answers before writing more code.

## Concept file template

```markdown
# <Tên concept>

## Keyword để tìm

<English keywords, comma-separated>

## Giải thích ngắn

<5-10 lines in Vietnamese>

## Trong code của mình

<path:line, update once the code is written>

## Tài liệu gốc

<links, official docs first>

## Câu hỏi tự kiểm tra

1. ...
2. ...
3. ...

## Ngày học / mốc

<YYYY-MM-DD, M1>
```
