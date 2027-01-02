# Fauve evaluations

These nine reviews cover 32 decisions about coding destinations, server settings, companion messages and local CI. Each task gives the reviewer a rule and a set of proposals. The runner keeps the answer key out of the reviewer's worktree.

## Run the offline checker

Run `pnpm harness:install` once in a fresh checkout. From the repository root, check the entire suite or select an exercise.

```sh
pnpm harness:eval
pnpm harness:eval --task fauve-companion-receipt
pnpm harness:eval --task fauve-local-ci
```

The local CI script runs the full checker. A passing run verifies the fixtures and grading in both Harness variants. It makes no model calls.

## Verify the companion and local CI behavior

- For `fauve-companion-receipt`, inspect the overlapping requests in `apps/gateway/src/session-dispatch.test.ts` and the held stream in `apps/desktop/e2e/companion-activity.spec.ts`. Check that each accepted message keeps its own confirmation until its task finishes and history contains only real messages.
- For `fauve-local-ci`, compare the commit reported by `agent-harness local-ci status` with the PR head. A pass on an earlier commit cannot verify a later edit.

## Verify the tool calls and resulting state

```sh
pnpm --filter @fauve/gateway exec vitest run src/companion-mcp.test.ts src/coder.test.ts
```

The gateway tests use a scripted provider, temporary storage and a simulated paired client. They exercise the HTTP MCP route and the actual approval and persistence logic.

| Review                        | Evidence to inspect                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fauve-coder-setup`           | Each of the companion, Medic and Coder can discover a machine, request approval on a follow-up and add a shortcut while keeping the gateway available. |
| `fauve-coder-parallel`        | A remote job remains active while the gateway runs its own task for the same project.                                                                  |
| `fauve-coder-board`           | The new board binding survives reopening with the same model, effort and Harness settings.                                                             |
| `fauve-server-parallel-limit` | The server validates the requested limit and waits for an owner decision.                                                                              |
| `fauve-coder-offline`         | A disconnected or revoked client cannot silently send the task to the gateway.                                                                         |
| `fauve-settings-authority`    | Card runs and delegated requests receive no settings route, even with an owner device ID.                                                              |
| `fauve-coder-atomic-save`     | An invalid folder, concurrent edit or storage failure leaves no partial destination or board change.                                                   |

To assess whether a live model chooses the right tools on its own, inspect its calls, the owner's decision and the resulting state in an isolated Fauve instance. A correct classification or a scripted provider alone cannot establish that behavior.
