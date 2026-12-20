# Learning path and project tour

The **path** (`.mentor-me/path.md`) is the ordered list of lessons still ahead. Two things write it: a topic too large
for one lesson, and the project tour. Its format is in [notebook-format.md](notebook-format.md).

## Splitting a large topic

1. List the topic's **flows**: each entry point (a route, a UI action, a job, a message, a CLI command) with the effect
   it leads to. For a change, every changed file belongs to a flow, to shared groundwork, or to a "mechanical" group
   (renames, generated code, formatting) that gets one line instead of a lesson.
2. Group them into 2–4 lessons that each fit 10 steps, ordered so each one needs only what earlier ones teach. When 4
   are not enough, make the first an overview lesson, and let the later ones be split again when the learner reaches
   them.
3. Write them to the path, then reply with the proposal: one line on why the topic is split, and the lessons as the
   menu, each with a one-line reason to care, the first recommended. Wait for the choice.
4. Study and teach only the chosen lesson.

Done when every flow and changed file is in a lesson or the mechanical group, and the learner has picked one.

## The tour

The tour is a lesson about the whole project, for a learner who does not yet know what to ask. It follows the same
pacing, known ground, snippet, and recording rules as any lesson. Its breadth is the point: study what each part is for
and how the parts connect, and read deeply only along the one request it follows.

Study the repo docs, the top-level folders, the build, deploy, and compose files, the entry points, and
`git log --since="3 months ago" --name-only --format=` for the areas that change most.

The lesson file has these sections in place of the usual ones, and the walkthrough follows them in order, 10 steps at
most:

1. **What it does**: who uses the system, for what, and the few domain terms everything else rests on.
2. **The main parts**: each service, app, or module with its one-line job and its technology, as a diagram of who talks
   to whom. With more than about seven, group them and teach the groups.
3. **One request, end to end**: the most typical user action, followed from its entry point to its effect through as
   many of the main parts as it touches, with snippets.
4. **Finding your way**: where things live, how to build, run, and test it, and the conventions that help a newcomer
   search.
5. **Where to go next**: 3–6 lessons in a sensible order, each with the reason it comes there. Write them to the path
   and offer the first ones as the menu.
6. **Sources**.

Done when the tour's steps are ticked and the path holds the suggested lessons.
