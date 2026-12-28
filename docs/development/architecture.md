# Oficina CAM architecture

The same JavaScript modules power the web app, single-file portable edition and Tauri desktop frontend. All three editions use CAM Core, a Rust crate compiled to WebAssembly for geometry, machining, simulation, image processing and NC calculations. A separate Rust crate handles native desktop integration through Tauri.

## Where to make a change

| Area | Source | Starting points |
| --- | --- | --- |
| Startup and interface | [app](../../src/app), [ui](../../src/ui), [translations](../../src/i18n) | [HTML entry](../../src/index.html), [application](../../src/app/app.js), [workspace](../../src/ui/workspace.js), [initial language](../../src/i18n/browser-language.js) |
| Model and image input | [importers](../../src/importers), [images](../../src/images), [geometry](../../src/geometry) | [model import](../../src/importers/model-import.js), [vector session](../../src/images/vector-session.js) |
| Project storage and multiple models | [projects](../../src/projects), [assembly](../../src/assembly) | [project format](../../src/projects/project.js), [write queue](../../src/projects/project-writer.js), [model assembly](../../src/assembly/assembly.js) |
| Tools, machines and fixtures | [tools](../../src/tools), [machines](../../src/machines), [safety](../../src/safety) | [tools](../../src/tools/tool-library.js), [operation presets](../../src/tools/operation-presets.js), [machine profiles](../../src/machines/machine-profile.js), [fixtures](../../src/safety/fixtures.js) |
| Toolpath generation | [CAM](../../src/cam), [workers](../../src/workers) | [engine](../../src/cam/engine.js), [calculation worker](../../src/workers/worker.js), [2D](../../src/cam/2d), [3D](../../src/cam/3d), [adaptive](../../src/cam/adaptive), [rotary](../../src/cam/rotary) |
| Verification and output | [simulation](../../src/simulation), [postprocessors](../../src/postprocessors) | [stock simulation](../../src/simulation/simulation.js), [program assembly](../../src/postprocessors/program.js), [controllers](../../src/postprocessors/post-processors.js) |
| CAM Core | [Rust sources](../../cam-core/src) | [WebAssembly loader](../../src/cam/cam-kernel.js), [build and parity checks](../../cam-core/README.md) |
| Shared application API | [application](../../src/application) | [project access](../../src/application/project-access.js), [operation registry](../../src/application/operation-registry.js), [operation reports](../../src/application/operation-report.js), [calculation jobs](../../src/application/calculation-jobs.js), [local release](../../src/application/local-release.js) |
| Extensions and assistants | [plugins](../../src/plugins), [desktop MCP](../../src/desktop/mcp-app.js) | [package validation](../../src/plugins/plugin-package.js), [runtime](../../src/plugins/plugin-runtime.js), [MCP tools](../../src/desktop/mcp-tools.json) |
| Native integration | [desktop modules](../../src/desktop), [Tauri](../../src-tauri) | [desktop bootstrap](../../src/app/desktop-bootstrap.js) |

On first use, `camKernel()` decodes the embedded bytes and compiles the WebAssembly module. Each worker caches its own compiled module. Each call creates a separate instance so callers can keep their stock data independent. If initialization fails, the loader returns `null` for callers that support a JavaScript fallback.

The [internal ABI check](../../scripts/build/cam-core-abi.mjs) compares Rust and Wasm function exports against the same list of names. It requires version 1, exported memory and no imports. It does not check parameter types.

## Shared behavior

- **Authorization and calculation.** UI, plugins and desktop MCP share project, operation and output services where applicable. Preserve the caller, revision, grant and job identity at every boundary. A plugin grant cannot enable MCP or authorize local release. The [P01 planner](../../src/application/plate-plan.js) prepares a private pocket and drilling draft. Review, calculation, simulation and [release checks](../../src/application/plate-release.js) remain separate. A simulation report cannot waive missing machine evidence.
- **Origin.** [Hole selection](../../src/geometry/origin-holes.js) works in oriented model millimetres. It prefers STEP topology and reuses the [mesh bore checks](../../src/cam/2d/future-drill-caps.js) for non-CAD models. Commit existing custom XY values through the normal setup invalidation path. Recheck placement after a model change.
- **Local data.** After the first save or tool change, the web app asks the browser to [keep its storage](../../src/projects/storage-persistence.js). A refusal changes nothing else.
- **Recovery.** IndexedDB and desktop storage use the same [recovery index](../../src/projects/recovery-index.js). At 10,000 slots, an existing copy can be replaced. Adding a slot fails with `RECOVERY_INDEX_FULL` before writing the copy or index. Older versions could leave 10,001 valid slots with a matching `latest` pointer. In that case, callers can list and read copies, but must explicitly remove an existing slot by ID before saving again. Neither adapter evicts a copy automatically. Both retain the pre-tab `legacy` copy under its original storage key.
- **Desktop MCP.** The [adapter](../../src/desktop/mcp-app.js) and lazy V2 host use the same [error mapping](../../src/application/input-failure.js) before and after host activation. Unknown codes become `INVALID_ARGUMENT`. V2 requests never fall back to legacy handlers.
- **Plugin packages.** The [offline SDK](../../sdk/plugins/package.mjs) reuses parsed files for guest compilation. It still passes the original package text to the [canonical verifier](../../src/plugins/plugin-package.js) separately for each declared edition.
- **Geometry.** The JavaScript paths for 2D contours and adaptive 3D share [squared distance to the nearest excluded grid cell](../../src/cam/boundary-distance.js). Callers apply the square root and grid spacing when they need physical distance.
- **NC preview.** The application calls `checkedOutputTarget(true)`, which uses the same [output staging](../../src/application/local-output.js) as export. [`stageNcText`](../../src/postprocessors/tool-files.js) keeps up to 180,000 characters per preview but consumes the full stream so validation can still reject the final move. The UI calls `output.check()` before displaying the result.

## Desktop MCP over stdio

Run the release executable with `--mcp-bridge` as its only argument. Send one UTF-8 JSON-RPC message per line and close stdin
to exit. The bridge processes messages in order and flushes each response or progress event. It skips an incomplete final line.
Requests and HTTP replies are limited to 36 MiB. The adapter expects the desktop server's fixed-length HTTP responses.

Open Oficina CAM separately and enable MCP in Settings. The bridge only reads the desktop settings and token, on each request.
A fresh HMAC challenge checks the loopback peer on the same socket before sending credentials. This protects against an unrelated
listener on the port. A process with access to the token or a live relay is outside that protection. Sessions stay in memory.
The desktop still enforces read-only mode and local NC release.

Only a complete HTTP 401 or 404 permits one retry after session recovery. If a connection fails after sending a command,
inspect the project before retrying. The [CI check](../../.github/workflows/mcp-bridge.yml) exercises release binaries over pipes.
Installed bundles and end-to-end use with the desktop UI remain untested here.

### Codex and Claude Code registration

The [native commands](../../src-tauri/src/mcp_clients.rs) serialize status, connect and disconnect operations.
Only the client name crosses into Rust. Each report contains a state and an optional fixed error code.
`connected` means the user configuration points to the current executable with `--mcp-bridge`. It says nothing about live sessions.
Only the official CLIs write server entries. Codex gets one local backup. Claude status reads only the named server from its JSON.
The app records verified commands in `mcp-clients.json` and repairs unchanged registrations on startup only if the old file is gone.
The [CI test](../../tests/desktop/mcp-clients-cli.mjs) uses isolated user directories and pinned CLI versions.

## Desktop ACP chat host (0.100)

The [host](../../src-tauri/src/agent_chat.rs) starts discovery on request. The webview selects an ID from the
[launch table](../../src-tauri/src/agent_chat/agents.rs) or a saved local profile. Rust builds the command, child environment
and a private temporary working directory. It never copies login files. The installed software runs with the user's OS
identity and can use its own login. An empty directory and disabled ACP filesystem and terminal capabilities do **not**
sandbox a native executable. Only use trusted local installations.

The Windows isolation probe covered Codex 0.180.0 with `@agentclientprotocol/codex-acp` 2.18.0 and Claude Code 2.1.358
with `@agentclientprotocol/claude-agent-acp` 0.120.1. These are the minimum CLI and adapter versions for the two profiles.
`verified` identifies a ready installation with one of those profiles. The probe did not test every later version or OS.
Codex requires a readable server inventory and disables each existing server and the features listed in the launch table.
Its patch tool can still request permission and must be denied. Claude uses empty tools and setting sources with strict MCP.
Antigravity, OpenCode, Vibe, Grok, Copilot, Qwen and Goose are `unverified`. Their own tools, settings and integrations
may operate independently of the CAM gate. CI exercises a [fake agent](../../tests/desktop/fake-acp.mjs) only for ACP.

The [custom command](../../src-tauri/src/agent_chat/custom.rs) is always unverified. Only the local settings bridge
can replace it. Version 1 of `chat-command.json` stores one name, resolved program and literal argument list atomically.
Each line is one argument, including spaces and quotes. No environment settings, shell evaluation or test run.
Windows uses the existing checked .cmd launcher and rejects .bat. Settings are plain text. Never put secrets there.
The [Antigravity check](../../src-tauri/src/agent_chat/antigravity.rs) requires a native binary containing the ACP server
identity and process-per-session option before using [Google's CLI](https://antigravity.google/docs/ide/extensions/acp/)
or the [registry executable](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json).
The ambiguous Unix name `antigravity` also requires a resolved `antigravity-acp` directory. Discovery never runs
that program. Wrappers and unrecognized builds can appear missing.

Each ACP chat gets a separate loopback port, bearer, MCP session owners, generation, renderer lifetime and
[policy](../../src-tauri/src/mcp/panel.rs). The server runs independently of the external MCP preference.
Only ACP agents advertising MCP HTTP can open a chat. The existing stdio bridge requires the external credentials
and cannot be substituted. The panel never reads or writes those files. The chat event stream carries a chat ID,
sequence and typed update. The broker separately routes CAM calls by native request ID. Mode changes and closure
abort that chat's renderer lifetime. A new mode requires fresh draft negotiation.

Only a structured, fully qualified tool name for this random server and current ACP session can select a unique
`allow_once` option. Ambiguous [permission requests](https://agentclientprotocol.com/protocol/v1/tool-calls) are cancelled.
Codex omits the tool name in these requests, so its configuration approves this server's tools and no others.
Display titles and arguments cannot grant access. Rust independently checks every MCP call against the same explicit
catalog used for listing. New tools, G-code and project export, artifact reads and release preparation are excluded.
The CAM adapter still checks revisions, job ownership, geometry and local approvals. Human review remains mandatory.

[Direct models](../../src-tauri/src/agent_chat/direct.rs) share the two slots, instructions, redactor, event sequence
and panel gate. They use the same Core catalog and call path with a private owner and no HTTP listener. Streaming
Chat Completions, Responses and Messages requests have no redirects or proxies. HTTP is limited to literal loopback
addresses and pinned localhost. A local service can still forward content. Stop drops the request. Only complete turns
enter the bounded in-memory history. No discovery request is made when loading saved settings.

The app data file `chat-models.json` (version 1) stores public profiles atomically, including whether authentication
is needed. Local presets request a key only after an authentication challenge. Keys are shared per URL origin
in Windows Credential Manager, macOS Keychain or Linux Secret Service (libsecret-1 loaded on demand). Removing a
profile leaves its key available to other profiles. Delete the key separately. The bridge returns presence only.
Before review, Rust checks the catalog shape and projects bounded fields from the same owned arguments that are
dispatched after approval. Hidden values are flagged. No arguments come back with the one-use approval ID.

Chats start in `read`. In `ask`, each mutation needs a single approval within 240 seconds. A mode change, turn end,
stop or close invalidates outstanding approvals. `edits` lasts only in that chat. The MCP session must have more than
255 seconds left before a review can start. The 15-second renderer lease starts after approval. The ACP prompt deadline
is 900 seconds. The host requests 300 seconds for the panel in
[Codex configuration](https://developers.openai.com/codex/config-reference/) and sets both
[Claude tool and idle timeouts](https://code.claude.com/docs/en/env-vars) to 300000 ms.
ACP v1 provides no portable per-tool timeout. Actual adapter handling of these overrides and other agents' timeouts
requires live validation. A disconnected HTTP peer fails the final dispatch check. An already claimed edit may have
completed before cancellation. No cancellation rolls back a committed operation.

Two chats can run concurrently, each with one prompt, bounded protocol queues and a 1 MiB line limit. Stop ends only
the current turn: it revokes access immediately and sends `session/cancel`. The chat then accepts the next prompt.
An agent that does not confirm within 10 seconds is terminated. Close and app exit terminate the process tree. On Windows a kill-on-close job contains
the launcher before it resumes. On Unix a group leader watches the desktop's pipe and kills its group on EOF.
Processes that deliberately leave a Unix process group fall outside this guarantee. The host emits fixed errors
and CAM activity, never raw diagnostics, permission details, or account metadata. Treat model text as untrusted.
Filtering credential-shaped strings cannot prevent deliberate disclosure by a malicious local program.

The [desktop panel](../../src/desktop/agent-chat.js) discovers assistants on first opening and starts one process
per project tab on first send. The tab strip signals changes. Local `list_projects` and `get_project` reads supply
the tab ID, safe name, revision and checked operation IDs. This context guides the assistant and does not grant
access or restrict the server to a tab. Switching tabs stops a pending turn. Hiding the panel keeps the chat,
while removing the tab or choosing a new conversation closes it. History and permission choices stay in memory.
Rust skips individual reviews in `edits` only for live STL, setup, operation, selection and calculation changes.
Draft actions, navigation, job cancellation, view and simulation still ask. Existing local approvals remain independent.
A [local journal](../../src/desktop/agent-chat-undo.js) binds each claim and delayed publication to a message.
It keeps eight pre-change tab snapshots across chats, sharing meshes. In-place draft publication is covered.
Undo requires the original active tab, book and revision. Only adjacent edits can be undone in reverse order.
Restoration discards results, advances the revision and pauses autosave until manual save. Normal edits can autosave.
Undo cannot reverse disk writes, library changes, tab creation or navigation. It is never a tool.
Rust adds fixed instructions only to the first prompt, outside the operator’s byte limit.
Serve the repository root locally and open [the preview](../../tests/desktop/agent-chat-preview.html) for a fake bridge.

## Source paths and public URLs

Use native relative imports between source files. The [shared asset catalog](../../scripts/build/sources.mjs) maps each runtime filename to its source. The development server and desktop build expose stable URLs such as `/app.js` and `/worker.js`. Their on-disk locations are `src/app/app.js` and `src/workers/worker.js`. OpenCV keeps its versioned vendor path. The desktop backend embeds the private MCP tool catalog directly from `src/desktop/mcp-tools.json`.

1. Pick a unique runtime filename across `src/`, including capitalization. Keep static ESM imports on individual lines. The desktop and development adapters rewrite these imports to public URLs, and the portable builder removes them when composing the bundle.
2. Do not add new behavior to `app.js`. Put it in a module of its area and pass the state it needs. Lint limits the file size. Lower the limit after each extraction.
3. Reference Worker and HTML assets by public URL. Keep relative dynamic imports in the same directory as their target. Update the [portable builder](../../scripts/build/portable.mjs) when introducing a new module or worker, including any separate worker scope it needs.
4. Keep rotary features behind the [rotary loader](../../src/cam/rotary/rotary-loader.js). Update its asset list for new lazy modules. The web build splits CAD, OpenCV, rotary code and six of the nine [languages](../../scripts/build/languages.mjs). The portable HTML embeds everything for offline use.
5. Run `npm run test:build`, the affected domain tests and the distribution checks in [CONTRIBUTING.md](../../CONTRIBUTING.md). The build test checks script locations, relative dependencies and public worker URLs.

Dynamic paths also include the desktop adapter's import of `./mcp-model-input.js` and that host's import of `./mcp-xyz.js`. The page and its calculation and fixture workers run one copy of the CAM core. The builder writes it to the `cam-core` script and the workers read it from there. Each worker has its own URL, message handler, Wasm memory and cancellation lifecycle.

The web page is [minified](../../scripts/build/minify.mjs) without renaming, so names in a stack trace match the source. Its [content policy](../../scripts/build/web-policy.mjs) allows inline scripts by hash. Add any new external address there and to the policy in `src-tauri/tauri.conf.json`.

## Build inputs and outputs

| Command | Entry | Generated output |
| --- | --- | --- |
| `npm start` | [Development server](../../scripts/development/serve.mjs) | Local HTTP on port 4173 |
| `npm run build` | [Web build](../../scripts/build/build-pages.mjs) | `site/` |
| `npm run portable` | [Portable builder](../../scripts/build/portable.mjs) | `portable-output/Oficina-CAM.html` |
| `npm run manual` | [Manual renderer](../../scripts/build/build-manual.mjs) | Eight manuals in `portable-output/` |
| `npm run desktop:prepare` | [Desktop builder](../../scripts/build/build-desktop.mjs) | `desktop-dist/` with English, a packaged reader and `manual-editions.json` |
| `npm run build:cam-core` | [CAM Core builder](../../scripts/build/build-cam-core.mjs) | [Checked-in WebAssembly payload](../../src/cam/cam-bytes.js) |

The [desktop builder for manuals](../../scripts/build/build-desktop-manuals.mjs) removes scripts from the documents and normalizes line endings, including embedded text examples. The [desktop session](../../src/desktop/desktop-manual.js) coalesces requests, discards stale responses and retries. The [native commands](../../src-tauri/src/manual.rs) only accept editions pinned by the executable, check every cached read and replace a file atomically after verification. The installed reader controls the sandboxed page. Web and portable builds still generate all eight standalone manuals. Russian UI uses English help.

The [release scripts](../../scripts/release) handle packaging metadata and artifacts. [Assets](../../assets) and [license notices](../../licenses) are source inputs. Third-party browser components retain their own notices under [src/vendor](../../src/vendor).

## Documentation and validation

The [manual sources](../manual) are grouped by language. English, Portuguese, Spanish, Polish and Turkish have chapter modules. German, Italian and French each have an edition module. Shared material, localized screenshots and example drawings are in [shared](../manual/shared), [screenshots](../manual/screenshots) and [examples](../manual/examples). Keep release archives under [releases](../releases) and project screenshots under [docs/screenshots](../screenshots).

The [automatic tests](../../tests/auto) mirror functional areas. Offline bundles have [separate checks](../../tests/portable). [Browser scenarios](../../tests/browser) cover real interaction. [Benchmarks](../../benchmarks) measure performance and can require a reference checkout or a specific model.
