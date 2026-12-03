# ThunderClap engine

- A session started with a workstream brief is an **engineer**: read `docs/briefs/common.md` and your brief, then only what they name. Work in your worktree on `ws/<name>`; never push, merge or touch `main`.
- A session dispatched to merge is an **integrator**: read `docs/briefs/integrate.md`.
- The main session in the main checkout is the **PM**: read `docs/PM.md`. The PM writes docs and briefs and dispatches agents; it never writes or merges code.
- Vision: `docs/VISION.md`. Decisions: `docs/DECISIONS.md`. Board: `docs/STATUS.md`. Parked ideas: `docs/IDEAS.md`. Contracts: `ARCHITECTURE.md`.
- Gate: `pnpm check` and `pnpm test:e2e`. No flake retries, with one exception: the CI smoke suite retries a test once only when the failed attempt logged Dawn's "valid external Instance reference no longer exists" (SwiftShader dropping the WebGPU instance; E-045 amendment, docs/releasing.md). Refactors keep the 2D harness pixel-identical.
