Oficina CAM 0.100.2 brings the desktop chat, agent permissions and local MCP connections together in **Settings → Artificial intelligence**.

## Desktop assistants

- Choose a default agent or model, test the connection and set limits for individual agents. The built-in chat works with the external MCP server off.
- After installing the Claude Code adapter, return to the chat or refresh the list. A new conversation can recover a blocked draft without sending it automatically.
- Review recent changes and undo supported edits in the active tab. Undo does not restore saved files.

## From CAD to simulation

- Transfer supported models, create dimensioned plates and flanges, or link a specific SolidCraft body. Refresh the linked body after a CAD change.
- Ask an authorized agent to identify openings, program pockets and drilling, and calculate and display toolpaths.
- Add or edit project fixtures and tool holder dimensions. The preflight now distinguishes missing measurements from a holder whose position cannot be verified. A local Save As dialog lets you choose the .ofcam destination.

## Before enabling local access

The optional MCP server listens on this computer. Enabling access without a key allows other local programs to use the permissions you grant. Start with read-only access and leave the server off on shared computers. Existing key-only setups keep their policy on upgrade.

Measure the actual tool assembly, verify clamps, review the simulation and check the CNC program locally before machining. Agents cannot release NC programs or run the machine.

[Illustrated manual](https://app.oficinacam.com/manual-en.html#mcp-desktop-chat) · [Local AI setup](https://github.com/gitalexcampos/oficina-cam/blob/v0.100.2/docs/universal-mcp.md)
