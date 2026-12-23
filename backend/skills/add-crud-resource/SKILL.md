---
name: add-crud-resource
description: Add a new resource end to end (Mongoose model, controller, routes, validation, auth, tests, React page) following the project's existing patterns.
triggers: crud, resource, model, controller, route, endpoint, entity, new feature, add module, scaffold
---
# Add a CRUD resource

1. **Copy, don't invent.** Find the most similar existing resource (`find_files *controller*`), read its model, controller, route file and the page that uses it. Your new files must look like siblings of those.
2. **Plan with `todo`:** model, controller, routes + registration in the server entry, validation, auth/ownership, tests, frontend page + route + nav link.
3. **Model:** same style as existing models (timestamps, owner field if others have one). Only the fields the user asked for; ask when the fields are truly unknown.
4. **Controller:** list / getOne / create / update / remove using the project's response helper and error style. Pick fields explicitly (never `Model.create(req.body)`). 404 for missing docs, 400 for bad ids/input.
5. **Routes:** mount under `/api/<plural>`, apply the project's auth middleware, register in the server entry file.
6. **Ownership:** if other resources scope queries to `req.user`, do the same in every query, including update/delete.
7. **Frontend:** page with loading, empty and error states; call the API ONLY through the shared api client; add route + nav link.
8. **Tests** in the project's test style (mock the DB).
9. **Verify** with `check_syntax` (it also catches wrong relative imports) and tests if allowed. In the answer list each new endpoint with method + path.
