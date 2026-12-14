---
description: Start the Noetix GRC web dashboard on localhost
argument-hint: "[port]"
---

Start the Noetix GRC web UI in the background so the user can browse and edit the register:

- Run `node "${CLAUDE_PLUGIN_ROOT}/ui/server.mjs"` as a background command from the current project directory, so it uses the same `./.noetix-grc` register as the MCP tools. If a port was given (**$ARGUMENTS**), set `NOETIX_GRC_PORT` to it.
- Tell the user the URL it prints (default http://localhost:4317), and that it is bound to localhost only.
