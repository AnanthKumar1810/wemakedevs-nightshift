# Verified APIs

## Local installation

- `node --version` returned `v24.24.0`.
- Project `package.json` declares `@future-agi/omega-core` at `1.9.0`. Its installed version is `1.9.0`.
- The installed core package declares `@future-agi/omega-memory` at `1.9.0`. Its installed version is `1.9.0`.
- Both package manifests map the root type export to `./dist/index.d.ts`.

## Root exports inspected

The TypeScript checker resolved these names from `@future-agi/omega-core`. The four memory exports also resolve from `@future-agi/omega-memory`. Paths start at `node_modules/@future-agi/`.

| Area | Export | Kind | Declaration |
| --- | --- | --- | --- |
| Agent | `OmegaRuntime` | class | `omega-core/dist/runtime.d.ts` L1124 |
| Agent | `AgentSpec` | interface | `omega-core/dist/types.d.ts` L993 |
| Agent | `RunInput` | interface | `omega-core/dist/types.d.ts` L1360 |
| Agent | `RunOutput` | interface | `omega-core/dist/types.d.ts` L1453 |
| Workflow | `defineWorkflow` | function | `omega-core/dist/framework.d.ts` L1941 |
| Workflow | `OmegaWorkflow` | interface | `omega-core/dist/framework.d.ts` L738 |
| Workflow | `AgentWorkflowRunner` | class | `omega-core/dist/workflow.d.ts` L622 |
| Workflow | `AgentWorkflowRunnerOptions` | interface | `omega-core/dist/workflow.d.ts` L423 |
| Workflow | `AgentWorkflowCheckpoint` | interface | `omega-core/dist/workflow.d.ts` L339 |
| Memory | `MemoryStore` | interface | `omega-memory/dist/stores/memory.d.ts` L69 |
| Memory | `InMemoryMemoryStore` | class | `omega-memory/dist/stores/memory.d.ts` L2160 |
| Memory | `FileMemoryStore` | class | `omega-memory/dist/stores/memory.d.ts` L2275 |
| Memory | `createMemoryRecord` | function | `omega-memory/dist/stores/memory.d.ts` L2905 |
| Store | `WorkflowRunStore` | interface | `omega-core/dist/workflow-runs.d.ts` L172 |
| Store | `InMemoryWorkflowRunStore` | class | `omega-core/dist/workflow-runs.d.ts` L280 |
| Store | `FileWorkflowRunStore` | class | `omega-core/dist/workflow-runs.d.ts` L309 |
| Store | `SqliteWorkflowRunStore` | class | `omega-core/dist/sqlite.d.ts` L293 |
| Checkpointer | `WorkflowCheckpointerOptions` | interface | `omega-core/dist/workflow-thread-checkpointer.d.ts` L8 |
| Checkpointer | `WorkflowCheckpointer` | interface | `omega-core/dist/workflow-thread-checkpointer.d.ts` L35 |
| Checkpointer | `createWorkflowCheckpointer` | function | `omega-core/dist/workflow-thread-checkpointer.d.ts` L86 |
| Provider | `ModelProvider` | interface | `omega-core/dist/types.d.ts` L777 |
| Provider | `ProviderRegistry` | class | `omega-core/dist/models.d.ts` L156 |
| Provider | `ChatCompletionsCompatibleOptions` | interface | `omega-core/dist/models.d.ts` L240 |
| Provider | `ChatCompletionsCompatibleProvider` | class | `omega-core/dist/models.d.ts` L566 |
| Trace | `TraceStore` | interface | `omega-core/dist/tracing.d.ts` L6 |
| Trace | `TraceEvent` | interface | `omega-core/dist/types.d.ts` L2341 |
| Trace | `TraceSink` | interface | `omega-core/dist/types.d.ts` L2349 |

`omega-core/dist/runtime.d.ts` L1290 declares the following method.

```ts
run(agent: AgentSpec, input: RunInput, options?: OmegaRuntimeRunOptions): Promise<RunOutput>;
```

## `tirion --version`

Exit code 0

```text
tirion 0.6.0.998+810b44006d6a
```

## `tirion vortex status`

Exit code 1

```text
Vortex

  Status             disabled
  SonarQube project  -
  Folder             -
  Connection         -
  Source             settings
  Ready              -
Vortex is off in the settings for this folder
  next: set it up with `tirion vortex setup --server <URL> --project <KEY>`
```

## Phase 3 CLI flags

Local Tirion 0.6.0.998 rejects top-level `--json` (exit 2). For a single aggregate JSON response, use `--prompt <PROMPT> --cd <DIR> --timeout <SECONDS> --prompt-permission-mode fail-on-ask --format result-json`. The installed binary accepted this combination with `--help`. Both `vortex status --json` and `ci failures --json` are listed in their subcommand help. The local disabled status appears in `data.phase`.

An offline smoke test with the real CLI and a simulated loopback provider returned `outcome: {"status":"completed"}`, with `session_id`, `final_text`, and `usage` at the root. The adapter normalizes this nested outcome and also accepts a string outcome. Vortex was disabled during the test.
