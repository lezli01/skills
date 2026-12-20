# mentor-me

A patient mentor for a codebase you're still learning. Most agents explain code as if you already know the project:
they drop domain terms, skip the "why", and assume you know what `PSP` or `OrderSaga` means. mentor-me assumes
you're new here and teaches:

- 🧭 **From the domain down.** Every lesson starts with why the change or code exists, using the ticket, the PR, and
  any docs it can find, then goes through the architecture, the class hierarchy, and the step-by-step flow that delivers
  the function.
- 🪜 **One step at a time.** A lesson is a guided walkthrough: it opens with a short map of the route, each reply
  teaches one idea and says where you are (`Step 3/9 · How it works (1/3)`), and every reply ends with a numbered menu
  of next steps, so you're never lost and never buried. Ask a side question any time; the menu brings you back.
- 🧾 **Reads the code with you.** Steps about code show the actual snippet (the loop, the branch, the method), cited
  as `path/to/file.ext:12-26`, and walk through it line by line, so you learn to read the code itself. When the step is
  about a change, you see the diff.
- 🧱 **Builds only on what you've seen.** Each step records what it actually covered, and check questions, quizzes, and
  recaps only use that. When you jump ahead, it bridges what you skipped. If you catch a gap ("you never told me
  that"), it owns it, explains it, and lets you retry.
- 🗺️ **Knows where to start, and when to stop.** On a project you've never seen, the tour shows what the system does,
  its main parts, and one request end to end, then suggests which lessons to take in which order. A topic too big for
  one lesson (10 steps at most) is split into a few, and you pick the first.
- 🤝 **Helps you own the change.** Lessons on a branch or PR include the decisions behind it: what it chose, what it
  assumes, and where it differs from the ticket. That helps most when an agent wrote the code and your name is on it.
- 🙋 **Gives you better questions.** Where no source explains something, the wrap-up offers up to three specific
  questions to send to a colleague.
- 📖 **No unexplained jargon.** Every abbreviation is written out in full at its first use ("DTO (Data Transfer
  Object)"), every domain term is defined, and guessed meanings are marked as guesses.
- 🎚️ **At your level.** You pick junior, medior, or senior once per project, and can set a different level for one
  technology, such as senior overall but junior in Angular. That sets how much general knowledge a
  lesson assumes. The project's domain is always explained in full, whatever your level.
- 🧠 **It remembers what it taught you.** A local profile and glossary track the concepts worth carrying forward, so
  later lessons recall instead of repeating. Optional check questions after each step, a quiz at the end, and
  `/mentor-me review` show which concepts need another pass. A concept you missed stays marked until you get it right.
- 🔦 **Teaches you to find your own way.** Once per lesson, an optional question sends you into the code to find
  something before the next step shows it.
- 🔎 **It gathers context.** Ticket IDs in the branch name and commits, the PR description, connected MCP (Model
  Context Protocol) servers such as Jira, Linear, Confluence, Notion, or Sentry, and the repo's own docs and ADRs
  (Architecture Decision Records). All lookups are read-only and listed under Sources. When a flow crosses into
  another repo, it reads that checkout too, if you have one next to this repo or give it the path.

## Install

```bash
npx skills add lezli01/skills --skill mentor-me
```

Install it globally (`-g`) so it can run from any project:

```bash
npx skills add lezli01/skills --skill mentor-me -g
```

Or, in Claude Code, install every skill in this repo as a plugin:
`/plugin install lezli01 --marketplace lezli01/skills`.

## Usage

From the repo you're learning:

```
> /mentor-me The changes on this branch
> /mentor-me PR 412
> /mentor-me ABC-123
> /mentor-me src/billing/RefundService.ts
> /mentor-me how does authentication work here?
> /mentor-me tour
> /mentor-me continue
> /mentor-me review
> /mentor-me set level senior
> /mentor-me set level Angular junior
```

With no topic, it explains the current branch's changes against the main branch. If there are none,
it offers the project tour and other places to start. For a ticket nobody has started, it teaches the existing code
the ticket is about, so you're ready to do the task yourself. The first run in a repo asks your
level.

mentor-me studies the topic first, then walks you through it in short steps: **Why**, **Where it sits**, **Hierarchy**,
**How it works**, **Patterns and conventions**, and, for a change, **Decisions**, with domain terms explained as they
come up, and a wrap-up with watch-outs, questions for a colleague, sources, follow-ups, and an offer of a short quiz.
Each reply ends with a menu like this one:

```
1. Next: How it works (1/3), from the API call to the saga (recommended)
2. Go deeper: why RefundSaga is a saga and not a transaction
3. Jump to another step on the map
4. Pause here
```

Above the menu sits an optional check question on what the step just explained: type an answer to get a quick verdict,
or pick a menu move to skip it. Answer with a number, `next`, or your own question. The full lesson is saved as a file
from the start, so you can also read it all at once in your editor. Stop whenever you like: `/mentor-me continue`, even
in a new chat, resumes the latest unfinished lesson or quiz where you left off, and tells you if the code it covers has
changed since. `/mentor-me review` asks about up to five concepts from earlier lessons, the ones you missed first.
Lessons are written in the language you ask in.

## The notebook

Everything mentor-me remembers lives in `.mentor-me/` at the root of the repo's main checkout, so all its
worktrees share one notebook:

```text
.mentor-me/
  profile.md          # your level and the concepts to carry forward (taught / solid / shaky)
  glossary.md         # the project's domain terms and abbreviations
  path.md             # the lessons still ahead, after a tour or a split topic
  lessons/            # every lesson and its walkthrough progress, with Mermaid diagrams for your IDE or Markdown viewer
```

On the first run, mentor-me adds `.mentor-me/` to the repo's local git exclude file (`.git/info/exclude`), so it is
never committed and your `.gitignore` stays untouched. It's plain Markdown, so you can edit it, and mentor-me respects
your edits. The format is in [references/notebook-format.md](references/notebook-format.md).

## Requirements

- `git` 2.31 or newer.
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
  For a pull request you don't have locally, it also fetches that PR's commits, without touching your branches or files.
- Only reads from external systems: it searches and reads tickets, PRs, and pages, and never creates, edits, or
  comments on them.
