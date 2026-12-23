# Team playbook

> Short, concrete rules. MERNPilot gives this to the Architect, Developer and Reviewer on every task.

## Structure
- routes → controllers → models; no business logic in routes
- one file per resource in each folder

## API conventions
- Success: `{ success: true, data }`; errors: `{ success: false, message }` with the right HTTP status (400 validation, 401/403 auth, 404 missing, 409 conflict)
- Validate every input before touching the database

## Security
- Never hard-code secrets; read from environment variables
- Check authentication AND ownership/role on every protected route

## Database
- Select only the fields you need; add indexes for fields you filter on
- Never trust `req.body` directly in `create/update`; pick fields

## Frontend
- API calls only through the shared api service
- Every screen handles loading, empty and error states

## Testing & done
- New logic gets a unit test; run `npm test` before approving
- Done = works, tested, no console errors, no leftover debug code
