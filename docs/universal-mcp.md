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
