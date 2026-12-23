---
name: ui-states-and-forms
description: Build forms and data views with proper loading, empty, error and success states and friendly validation.
triggers: form, input, validation, loading, empty state, error state, skeleton, spinner, toast, table, list
---
# Forms & UI states

1. Every data view has 4 states: **loading** (skeleton/spinner after 300ms), **empty** (what it is + a clear next action), **error** (what happened + Retry), **content**.
2. **Forms:** visible labels, correct `type`/`autocomplete`/`inputMode`, validate on blur and on submit, clear the error as soon as it is fixed, keep what the user typed on failure, disable the submit button only while submitting, show the server error near the form.
3. Button text = verb + object ("Create project"); show progress text while saving ("Saving…").
4. Destructive actions: name the thing in the confirm ("Delete project Alpha?") and offer undo when possible.
5. Don't lose data: warn on leaving a dirty form.
6. After success: confirmation (toast/inline), update the list without full reload.
7. Handle double-submit and race conditions (ignore stale responses; abort previous fetch).
