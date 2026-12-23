---
name: react-state-and-data
description: Structure React state, effects and data fetching correctly: where state lives, custom hooks, abort/cleanup, avoiding stale data.
triggers: react, hook, state, useeffect, usestate, context, fetch, rerender, props, component bug
---
# React state & data

1. State lives in the **lowest common parent**; derive values instead of storing them; never mirror props in state.
2. `useEffect` is for syncing with the outside world (fetch, subscriptions, timers). Always return a cleanup; abort fetches with `AbortController`; dependency array complete (no eslint-disable).
3. Fetch pattern: a custom hook `useThing(id)` returning `{ data, loading, error, refetch }`; ignore responses from outdated requests.
4. Lists need stable `key`s (ids, not index when order changes). Don't create components inside components.
5. Updating from previous state → functional form `setX(x => …)`.
6. Context for rarely-changing global values (auth, theme); not for fast-changing state.
7. Memoise only after measuring. Keep components < ~150 lines; extract by responsibility.
8. Handle loading/empty/error explicitly (see ui-states-and-forms).
