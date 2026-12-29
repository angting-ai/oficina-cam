# Local AI integration · design record

Baseline 713e979 (0.100.1). Keep one native loopback transport and the webview CAM service.
The private chat gate and external listener have independent lifetimes. Do not start a CLI at launch.
No third-party implementation has been imported.

## What we found

- [SolidCraft v0.72.1 MCP](https://github.com/tangency-labs/solidcraft/blob/v0.72.1/docs/mcp.md)
  and [HTTP implementation](https://github.com/tangency-labs/solidcraft/blob/v0.72.1/crates/mcp-server/src/http.rs)
  use loopback and a credential. The CLI can discover it on the machine.
  The automatic CAD link uses a separate desktop control socket and a local capability.
  It does not prove that public web content should have access. Keep the existing body-specific,
  revision-checked STEP export and explicit mesh fallback. SolidCraft's source license is MIT/Apache-2.0.
  [Agent chat](https://github.com/tangency-labs/solidcraft/blob/v0.72.1/docs/agent-chat.md)
  separates permission to change the document from the agent's own shell permissions.
- Oficina already has a private chat gate, ACP processes, native providers and an OS key store.
  External HTTP formerly required a key even on loopback. Make keyless access an explicit opt-in
  for local native clients. Existing keyed profiles must not become public on upgrade.
  Any process on the same computer can then act within the granted scope. This is unsuitable
  for untrusted multi-user computers. Never enable CORS, listen on all interfaces or trust forwarded headers.
- The v2 draft negotiation latched a restriction on the entire session. Distinguish read-only
  discovery from entering the isolated draft workflow. Keep draft ownership, revision checks,
  human NC review and explicit project identity. Do not route generic requests through a pilot part.
- Prefer document/body references to large inline payloads. Bounded geometry parameters can
  describe simple examples without file privileges. Never expose shell or unrestricted path tools.

## Interoperability

Use [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
with explicit supported version negotiation. For newer [protocol revisions](https://modelcontextprotocol.io/specification/2026-07-28/basic/lifecycle)
refuse unsupported wire versions rather than claiming compatibility. Use the existing
[stdio bridge for local desktop clients](https://modelcontextprotocol.io/docs/develop/connect-local-servers).
Clients still need an endpoint or launcher. No automatic editing of another application's files on startup.
See [Claude Code](https://code.claude.com/docs/en/mcp), [Codex](https://developers.openai.com/codex/mcp/),
[Gemini CLI](https://geminicli.com/docs/tools/mcp-server/), [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers)
and [ACP](https://agentclientprotocol.com/protocol/overview). A native CLI is not necessarily an ACP adapter.

## Desktop test procedure

Start with the external server off. Choose **Settings → Artificial intelligence**. Switching on **Let AI agents connect**
exposes only the loopback endpoint. If a previous installation has key-only access, use its existing configuration
or explicitly switch off and back on to enable the new policy. The same permission ceiling applies to every local
client, including other processes on a shared computer. Stop the server when you finish. The basic HTTP
configuration omits the key. The installed executable also implements `--mcp-bridge` over stdio.

Use protocol 2025-03-26, 2025-06-18 or 2025-11-25. Capability discovery with an empty argument object leaves
the session in live mode. Only request the v2 prepare scope for isolated proposals. Use the active project ID and
the returned revision for each write. Use the job ID to poll progress, cancel work and confirm publication.
No client receives machine execution or NC release authority. A successful preflight does not verify a stock simulation.
Check the list of missing assembly components and the local simulation before deciding whether to export.

For internal chat, keep MCP off, select a trusted agent or a model and try **Test**. Desktop probes an actual
turn without the project. The Claude Code and Codex integrations require the corresponding ACP adapter.
After installation, refocus the chat or refresh the assistant list. Discovery checks installation only.
The first explicit message starts the session. A blocked draft is not sent on refresh.
Chat history is local to the running application. API presets include [Gemini](https://ai.google.dev/gemini-api/docs/openai)
and [DeepSeek](https://api-docs.deepseek.com/). No keys or external executables travel inside project files.

### Workholding in an open project

Read the active project and revision. Use **update_workholding** with measured holder diameter and length
together, or add up to six fixtures per request. Use model coordinates in mm, XY centers from the lower left
of the oriented model and bottom Z relative to the model top. Provide dimensions and clearance for every fixture.
Only explicit edit mode replaces matching IDs. The machine library is unchanged. Measure the shank diameter and
tool stickout for each operation. Recalculate affected paths and run **check_machining**. Inspect the returned
missingMeasurements and incomplete components separately. A measured holder still needs a known stickout to locate it.
Close simulation before **save_project_as**. The desktop file dialog stays under operator control.
Only a confirmed write reports saved=true. Never retry a cancellation automatically.

### Examples

**PT** — Crie uma placa de 80 × 50 × 10 mm com um bolsão central de 40 × 22 mm, R4 e profundidade de 4 mm.
Inclua quatro furos passantes de Ø6 mm a 10 mm das bordas. Envie o modelo diretamente ao Oficina CAM em uma
nova aba, configure o bloco e o zero, consulte a biblioteca, programe o desbaste e a furação e abra a simulação.
Informe as verificações parciais. Não exporte código NC.

**EN** — In a new Oficina CAM tab, create a 100 mm diameter flange, 12 mm thick, with a central 30 mm bore
and six 6 mm holes on a 75 mm pitch circle. Calculate pocket roughing for the bore and drilling for the six holes.
Check the results, list any unverified components and open the simulation. Do not export NC.

### Boundaries

The simple blank generator accepts rectangular or circular blanks with disjoint round holes and rectangular
pockets with optional corner fillets. Use a supplied file or an exact SolidCraft body for other solids.
Live machining covers supported XYZ strategies. Complex assemblies, rotary work and operations with unresolved
selections remain subject to local review. A successful client configuration check cannot confirm that a particular
remote provider, conversation or account has enabled local tools. A busy SolidCraft control server can reject
additional sessions before receiving their first request. Do not resolve that by linking another body.
