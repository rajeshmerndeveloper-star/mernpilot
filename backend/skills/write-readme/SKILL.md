---
name: write-readme
description: Write or update README/docs that a new developer can follow: what it is, setup, env vars, scripts, structure, how to test.
triggers: readme, documentation, docs, document, setup guide, onboarding, explain project
---
# Write a README that works

1. Read package.json scripts, `.env.example`, folder layout and the main routes before writing. Every command you write must exist.
2. Sections in order: **What it is** (2 lines) → **Features** → **Quick start** (copy-paste commands, prerequisites with versions) → **Environment variables** (table: name, required, example, what it does) → **Scripts** → **Project structure** → **API/Usage** → **Testing** → **Troubleshooting** (real errors seen) → **Roadmap/License**.
3. Never include real keys. Use `YOUR_KEY_HERE`.
4. Keep ONE README for the project (link to detailed docs only when really needed); prefer short sentences and tables over paragraphs.
5. Verify claims against the code; mark anything you could not verify.
