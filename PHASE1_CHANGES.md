# Phase 1 — Provider fix + Office Mode

## FIRST: rotate your API keys
The previous zip had real keys in `backend/.env`. Treat them as leaked: regenerate them
(Groq, DeepSeek, Together, OpenRouter) and put the new ones in YOUR local `backend/.env`.
This zip ships NO `.env` — copy `backend/.env.example` to `backend/.env` and fill it
(or keep your existing local .env and just add the new variables).

## What changed
| File | Change |
|---|---|
| `backend/services/providers.js` (NEW) | Live model discovery from each provider's `/models`; priority + fallback (no more "race" burning every quota); cooldown on 429/bad key; dead models blacklisted; timeouts; SDK auto-retry off; Office Mode |
| `backend/services/gemini.js` | Now a thin facade over providers.js. Same exports, so no other service changed |
| `backend/routes/aiRoutes.js` | `POST /api/ai/health`, `POST /api/ai/office-mode`; `GET /api/ai/status` now returns details |
| `backend/services/agentOrchestrator.js` | Dev agent: if the model ignores the `<!-- FILE: -->` format, one automatic re-format pass so "Apply" works |
| `backend/services/rag.js` | Batched embeddings, only changed files re-embedded, deleted files cleaned, vectors cached in memory |
| `backend/models/Embedding.js` | `textHash` field |
| `backend/services/scanner.js` + aiController | `scanProjectAsync` (does not block the server), skips files > 512KB |
| `frontend/.../ProviderStatus.jsx` | Topbar pill: provider status, "Test all", Office Mode switch |
| `.env.example`, `.gitignore` | Added (README referenced a missing .env.example) |

## Providers (any one is enough; add more for fallback)
Groq, Gemini (Google AI Studio), Cerebras, Mistral, OpenRouter (free models only), Together, DeepSeek.
Model names are discovered automatically. Pin with `GROQ_MODELS=a,b` if you want.

## Office Mode
Set `OFFICE_MODE=true` (or flip the switch in the topbar). Only `ollama` / `private` providers are used:
- Local: install Ollama, `ollama pull <model>`, set `OLLAMA_MODEL=<model>`
- Or a company-approved OpenAI-compatible endpoint: `PRIVATE_API_BASE_URL`, `PRIVATE_API_KEY`, `PRIVATE_MODEL`
Use this for any company code. Never put office code through free online providers.

## Not touched yet (next)
Terminal and Agent panel redesign, Task Mode pipeline (Phase 2).
