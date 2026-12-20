# Project memory

> Decisions, rules and gotchas for this project. MERNPilot gives them to the AI on every task and chat. Edit freely; commit it with your code.

- [2026-12-19] gotcha: The backend code is not present in this codebase; the frontend calls `POST /auth/login` via an API client with `baseURL: '/api'`, implying a separate or external backend service.
- [2026-12-19] gotcha: Authentication tokens and user data are stored in `localStorage` under the specific keys `mp_token` and `mp_user`, which are used by the axios interceptor and AuthContext.
