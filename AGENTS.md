# FalsifyShift

## Operating Rules

- Run eval, simulation, workflow, and framework checks before release.
- Treat learning as reviewable evidence, not silent mutation.
- Keep sandbox, memory, and external action policy explicit.
- Use the application code in `src/` and the tests in `tests/`. The previous echo starter has been removed.
- Verify changes with `npm run typecheck`, `npm test` and `npm run test:coverage`.
- Keep credentials, scanner output and local execution state out of version control.
