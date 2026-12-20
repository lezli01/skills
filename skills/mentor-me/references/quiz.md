# Quiz and review

Both ask the learner to recall what they were taught, **one question per reply**, each followed by the menu. An answer
gets a right or wrong verdict with a short explanation, and updates the profile by the status rules in
[notebook-format.md](notebook-format.md). The menu offers a hint, skipping the question, and stopping.

## Quiz

Offered in a lesson's wrap-up: 3–5 questions drawn from the ticked steps' covered notes, new ones rather than repeats of
the check questions, favouring concepts missed in a check.

Keep the `Quiz:` line under the wrap-up step current, as the format file shows: write it before sending each question,
and update it after each answer or skip, so a new chat can pick the quiz up. Set it to `done` after the last question,
or `stopped` when the learner ends it.

## Review

`/mentor-me review` practises concepts from earlier lessons, without a new lesson.

1. Pick up to 5 profile concepts: `shaky` ones first, then `taught` ones, oldest first. When every concept is `solid`,
   take the ones checked longest ago. With an empty profile, say so and offer topics in the menu.
2. Reread each concept in the lesson that taught it, and in the code as it is now. When the code no longer matches,
   teach the difference in place of the question and correct the profile entry.
3. Open with one line naming how many concepts are up, then ask about the first. Ask for use rather than definition:
   what happens if, where would you change, which part handles.
4. After a wrong answer, explain the concept again in full, with its snippet, and move on to the next.
5. Close with the concepts that moved to `solid`, the ones still `shaky`, and the menu: the lesson that covers the
   weakest one, the next lesson on the path, or finish.

Done when each picked concept was answered or skipped, or the learner stopped, and the profile holds the results.
