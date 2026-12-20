# Report format

The user reads this report to decide what to approve, so it must be quick to scan: lead with the counts, put every
action in one numbered list, and push the OK items to the end. Use only plain Markdown: terminals show HTML tags as text.

## Template

````markdown
## keepup report: Claude Code

**36 items checked** · 🔴 1 deprecated · 🟠 2 stale · 🟡 2 updates · ✅ 30 OK · ❔ 1 unknown · 🔕 0 decided earlier · 👤 2 need you

### Actions

| # | Item | Where | Now → Proposed | Why | 👤 |
|---|------|-------|----------------|-----|----|
| | **🔴 Deprecated** | | | | |
| 1 | `github` MCP server | `~/.claude.json` | `@modelcontextprotocol/server-github` → `github/github-mcp-server` (remote) | npm marks the package deprecated; [notice](https://...) | re-auth |
| | **🟠 Stale** | | | | |
| 2 | `CLAUDE.md` line 12 | project | remove | names `old-tool`, which is not installed | |
| 3 | `config.toml.bak` | `~/.codex/` | move to backups | leftover backup, 4 months old | |
| | **🟡 Updates** | | | | |
| 4 | Claude Code | global | 2.1.250 → 2.1.278 | [changelog](https://...) | restart |
| 5 | `find-skills` skill | `~/.agents/skills` | update | `npx skills check` reports a newer commit | |

### Needs you

- **#1**: sign in to GitHub when the new server first connects.
- **#4**: restart Claude Code after the update.

### Couldn't check

- `metabase` MCP server (`http://internal-host/...`): not reachable from here; check with its owner.

Out of scope: Codex and Cursor are also installed here. Run keepup inside each of them to check their setups.

**✅ 30 OK:** plugins (3), skills (12), MCP servers (4), helper CLIs (6), config files (5)

Apply all 5 actions, pick numbers (e.g. `1,4,5`), or none?
````

## Rules

- **The counts are items and must add up**: deprecated + stale + updates + OK + unknown + decided earlier = items
  checked. Start from the check script's `counts` and move each item you settled. Leave 🔕 out when it is 0, and otherwise name
  those items in one line, so the user can ask for them back. 👤 counts actions
  already included in those, so it stays out of the sum.
- **One row per action.** When one fix covers several items (for example, one `npx skills update` updates many skills), list it
  once and name the items in **Item**. A locally modified skill always gets its own row, marked `choose`, saying that the
  update overwrites the user's edits.
- **Proposed** is the concrete end state: a version, a replacement, `remove`, or the corrected value.
- **Why** gives one piece of evidence, linked when it is a URL. Leave detailed explanations out of the table.
- **👤** names what the user will have to do (`restart`, `sudo`, `re-auth`, `GUI`, `choose`), or stays empty.
- Name the agent in the title. List other installed agents in one closing line, as out of scope.
- Order within each group: the agent itself first, then MCP servers, skills, plugins, helper CLIs, config.
- Skip empty groups. When there is nothing to do, report the summary line and the OK list, and stop.
- **Risky updates** get ⚠️ before the item name and their additions in **Why**, such as "adds a hook: `Stop: node x.mjs`". When there
  are any, the closing question says that "all" leaves them out: "Apply all 5 (without ⚠️ #4), pick numbers, or none?"
- Known vulnerabilities go first in their group, with the advisory linked: `https://osv.dev/vulnerability/<id>`.
- Never show secret values. Refer to an env var or header by its name.
