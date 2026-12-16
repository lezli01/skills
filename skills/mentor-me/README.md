# mentor-me

A patient mentor for a codebase you're still learning. Most agents explain code as if you already know the project:
they drop domain terms, skip the "why", and assume you know what `PSP` or `OrderSaga` means. mentor-me assumes
you're new here and teaches:

- 🧭 **From the domain down.** Every lesson starts with why the change or code exists, using the ticket, the PR, and
  any docs it can find, then goes through the architecture, the class hierarchy, and the step-by-step flow that delivers
  the function.
- 📖 **No unexplained jargon.** Every abbreviation is written out in full at its first use ("DTO (Data Transfer
  Object)"), every domain term is defined, and guessed meanings are marked as guesses.
- 🎚️ **At your level.** You pick junior, medior, or senior once per project. That sets how much general knowledge a
  lesson assumes. The project's domain is always explained in full, whatever your level.
- 🧠 **It remembers what it taught you.** A local profile and glossary track the concepts you've learned, so later
  lessons recall instead of repeating, and an optional quiz shows which concepts need another pass.
- 🔎 **It gathers context.** Ticket IDs in the branch name and commits, the PR description, connected MCP (Model
  Context Protocol) servers such as Jira, Linear, Confluence, Notion, or Sentry, and the repo's own docs and ADRs
  (Architecture Decision Records). All lookups are read-only and listed under Sources.

## Install

```bash
npx skills add lezli01/skills --skill mentor-me
```

Install it globally (`-g`) so it can run from any project:

```bash
npx skills add lezli01/skills --skill mentor-me -g
```

Or, in Claude Code, install every skill in this repo as a plugin: `/plugin install lezli01 --marketplace lezli01/skills`.

## Usage

From the repo you're learning:

```
> /mentor-me The changes on this branch
> /mentor-me PR 412
> /mentor-me ABC-123
> /mentor-me src/billing/RefundService.ts
> /mentor-me how does authentication work here?
> /mentor-me set level senior
```

With no topic, it explains the current branch's changes against the main branch. The first run in a repo asks your
level.

Each lesson has the same eight sections: **Why**, **Domain terms**, **Where it sits**, **Hierarchy**, **How it
works**, **Patterns and conventions**, **Watch-outs and next steps**, and **Sources**. It ends with a few follow-ups
to dig into and an offer of a short quiz. Lessons are written in the language you ask in.

## The notebook

Everything mentor-me remembers lives in `.mentor-me/` at the repo root:

```text
.mentor-me/
  profile.md          # your level and every concept taught (taught / solid / shaky)
  glossary.md         # the project's domain terms and abbreviations
  lessons/            # every lesson, with Mermaid diagrams for your IDE or Markdown viewer
```

On the first run, mentor-me adds `.mentor-me/` to the repo's local git exclude file (`.git/info/exclude`), so it is
never committed and your `.gitignore` stays untouched. It's plain Markdown, so you can edit it, and mentor-me respects
your edits. The format is in [references/notebook-format.md](references/notebook-format.md).

## Requirements

- `git`.
- Optional: `gh`, for PR descriptions and PRs by number.
- Optional: connected MCP servers for your issue tracker, docs, or error tracker, for richer context.
- No Node.js or other runtime is needed. The skill is instructions only.

## Supported platforms

Windows, macOS, and Linux. Every command it runs is `git` or `gh`, which behave the same on all three.

## Supported agents

Works in any agent supported by the [`skills` CLI](https://github.com/vercel-labs/skills). Agents with MCP servers
connected get context from your tracker and docs; others use `git`, `gh`, and the repo's docs. In agents that can
start subagents (such as Claude Code), research for large topics is split across subagents. Agents without a question
tool ask your level as a plain chat message.

## Safety

- Read-only on your project. It writes only inside `.mentor-me/` and adds one line to `.git/info/exclude`.
- Only reads from external systems: it searches and reads tickets, PRs, and pages, and never creates, edits, or
  comments on them.
