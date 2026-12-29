# Fauve settings evaluations

These seven reviews cover 28 decisions about managing coding destinations and server settings. The examples use fictional project and machine names. Each task gives the reviewer a rule and four proposals. The runner keeps the answer key out of the reviewer's worktree.

## Run the offline checker

From the repository root, use the `agent-harness` executable bundled with the Harness Manifesto plugin. Set `HARNESS_ROOT` to the plugin's installation directory.

```sh
"$HARNESS_ROOT/bin/agent-harness" eval --suite tests/harness-evals
```

Add `--task fauve-coder-setup` to check one exercise. A passing checker run verifies the fixtures and grading in both Harness variants. It makes no model calls.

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
