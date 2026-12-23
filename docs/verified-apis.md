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

## Phase 4 | Omega 1.9.0 signatures

Selected declaration lines from `node_modules/@future-agi/omega-core/dist/`. The left column gives the source line. Optional members outside the integration are omitted.

### `runtime.d.ts` · `OmegaRuntime`

```text
1124  export declare class OmegaRuntime {
1272      constructor(options?: OmegaRuntimeOptions);
1290      run(agent: AgentSpec, input: RunInput, options?: OmegaRuntimeRunOptions): Promise<RunOutput>;
```

### `types.d.ts` · `TraceSink`

```text
2349  export interface TraceSink {
2350      record(event: TraceEvent): Promise<void> | void;
```

### `types.d.ts` · `ModelProvider`

```text
777  export interface ModelProvider {
851      generate(request: ModelRequest): Promise<ModelResponse>;
```

### `models.d.ts` · `ProviderRegistry`

```text
156  export declare class ProviderRegistry {
159      register(provider: ModelProvider): this;
161      get(id: string): ModelProvider;
163      has(id: string): boolean;
165      list(): readonly string[];
```

### `models.d.ts` · `ChatCompletionsCompatibleOptions`

```text
240  export interface ChatCompletionsCompatibleOptions extends OmegaNativeStructuredOutputOptions, ChatCompletionsRouteOptions {
369      readonly id: string;
382      readonly totalTimeoutMs?: number;
388      readonly model: string;
390      readonly baseUrl: string;
392      readonly apiKey?: string;
```

### `models.d.ts` · `ChatCompletionsCompatibleProvider`

```text
566  export declare class ChatCompletionsCompatibleProvider implements ModelProvider {
596      constructor(options: ChatCompletionsCompatibleOptions);
610      generate(unmaskedRequest: ModelRequest): Promise<ModelResponse>;
```

### `framework.d.ts` · `defineWorkflow`

```text
1941  export declare function defineWorkflow(options: DefineWorkflowOptions): OmegaWorkflow;
```

### `framework.d.ts` · `toolStep`

```text
1955  export declare function toolStep(id: string, toolLike: ToolName | ToolDefinition, options?: OmegaToolWorkflowStepOptions): OmegaWorkflowStep;
```

### `framework.d.ts` · `OmegaWorkflow`

```text
738  export interface OmegaWorkflow {
739      readonly workflow: AgentWorkflow;
```

### `workflow.d.ts` · `AgentWorkflowRunnerOptions`

```text
423  export interface AgentWorkflowRunnerOptions {
474      readonly durability?: "sync" | "async" | "exit";
492      readonly onCheckpoint?: (checkpoint: AgentWorkflowCheckpoint, context: Readonly<Pick<AgentWorkflowStreamEvent, "workflowId" | "workflowRunId" | "traceId">>) => Promise<void> | void;
```

### `workflow.d.ts` · `AgentWorkflowRunner`

```text
622  export declare class AgentWorkflowRunner {
671      constructor(options?: AgentWorkflowRunnerOptions);
685      run(workflow: AgentWorkflow, input: AgentWorkflowRunInput): Promise<AgentWorkflowRunOutput>;
700      resume(workflow: AgentWorkflow, input: AgentWorkflowRunInput, options: AgentWorkflowResumeOptions): Promise<AgentWorkflowRunOutput>;
```

### `workflow-thread-checkpointer.d.ts` · `createWorkflowCheckpointer`

```text
86  export declare function createWorkflowCheckpointer(options: WorkflowCheckpointerOptions): WorkflowCheckpointer;
```

### `workflow-thread-checkpointer.d.ts` · `WorkflowCheckpointerOptions`

```text
8  export interface WorkflowCheckpointerOptions {
10      readonly store: WorkflowRunStore;
17      readonly durability?: WorkflowCheckpointDurability;
```

### `workflow-runs.d.ts` · `WorkflowRunStore`

```text
172  export interface WorkflowRunStore {
174      save(record: WorkflowRunCreate): Promise<WorkflowRunRecord>;
176      get(id: string): Promise<WorkflowRunRecord | undefined>;
178      list(status?: AgentWorkflowRunStatus): Promise<WorkflowRunRecord[]>;
187      saveIf?(id: string, build: (current: WorkflowRunRecord | undefined) => WorkflowRunCreate | undefined): Promise<WorkflowRunRecord | undefined>;
```

### `sqlite.d.ts` · `SqliteWorkflowRunStore`

```text
293  export declare class SqliteWorkflowRunStore implements WorkflowRunStore {
299      private constructor();
300      static open(databasePath: string, options?: SqliteStoreOptions): Promise<SqliteWorkflowRunStore>;
301      save(input: WorkflowRunCreate): Promise<WorkflowRunRecord>;
303      get(id: string): Promise<WorkflowRunRecord | undefined>;
304      appendCheckpoint(entry: WorkflowRunCheckpointAppend): Promise<WorkflowRunRecord>;
306      saveIf(id: string, build: (current: WorkflowRunRecord | undefined) => WorkflowRunCreate | undefined): Promise<WorkflowRunRecord | undefined>;
322      close(): void;
```

The five tool steps run through AgentWorkflowRunner. The synchronous onCheckpoint callback saves each application snapshot together with the SDK checkpoint using SQLite saveIf. The stage hook runs after that write. A completed record has SDK status `succeeded` and application output `COMPLETED`. Recovery assumes one active worker per run. A kill within an unfinished stage can leave uncommitted external effects.
