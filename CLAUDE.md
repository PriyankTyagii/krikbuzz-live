# Krikbuzz Live — working rules

`SPEC.md` in this repo root is the source of truth. Read it before changing anything.

- Build one phase at a time. Stop when its "done when" checks pass and show the results.
- Keep every endpoint, field, status code and socket message exactly as written in "API contract".
- Write the test before the code for everything in "Hard parts".
- Commit after each working step with a plain message. Never rewrite history or change commit dates.
- Never commit secrets. Keep `.env.example` current.
- Do not add a dependency that is missing from "Tech stack" without asking.
- Keep functions short and names plain. Every line has to be explainable in an interview.
- After each phase, update the AI usage log in `README.md`. Also write `NOTES.md` (git-ignored): what was
  built, which file to read first, what broke and the fix, and five interview questions with short answers.
- If the spec looks wrong or unclear, stop and ask. Do not guess.

## Shape of the code

| Path | Holds |
| --- | --- |
| `shared/` | Cricket rules, game script, seals, stats, types. Used by server, browser and tests. |
| `server/` | One Node process: API, sockets, ball clock, database. |
| `web/` | React app. Vite root is `web`, built to `dist/`, served by Express. |
| `test/` | `unit/`, `contract/`, `sockets/`, `evals/`. |
| `scripts/` | One-off tools: bank writer, load test, VAPID keys. |

## House style

- Local imports end in `.ts`. Shared code is imported as `#shared/rules.ts`.
- No `enum`, no parameter properties, no decorators — Node strips types, it does not compile them.
- `type` imports are written `import type { X } from ...` (`verbatimModuleSyntax` is on).
- Plain SQL through `pg`. No ORM, no query builder.
- Every request body and every AI reply is parsed with Zod before use.
- Errors are `{ "error": "code", "message": "plain words" }`.
