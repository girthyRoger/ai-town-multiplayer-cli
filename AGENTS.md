# For agents working on this repository

Work and decisions are tracked in beads, in the database shared with
[ai-town-multiplayer](https://github.com/girthyRoger/ai-town-multiplayer): its `AGENTS.md` says how to use them.

## Commits and pull requests

**Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0-beta.2/), and say
[why, not only what](https://carlosschults.net/en/your-commit-messages-suck):

```
<type>(<optional scope>): <what the commit does>

<why it was needed, then how it is solved, in broad terms>

BREAKING CHANGE: <only if there is one: what breaks, and what to do about it>
Refs: town-abc
```

- **Type**: `feat` (someone playing, watching or hosting can do or see something new), `fix` (a bug), or else `docs`,
  `refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`.
- **Scope**: the part of the code, one word, when it helps: `help`, `watch`, `update`.
- **Summary**: imperative ("add", not "added"), lower case, no full stop. Aim for 50 characters, never more than 72 with
  the type. Versions and bead numbers go below it, not in it.
- **Body**: after a blank line, wrapped at 72. Give the problem or the reason first; the diff already shows the details.
  Leave it out only when the summary says everything.
- **`BREAKING CHANGE:`** is for a change that stops something that worked, such as a command
  renamed or removed.
- **One commit, one change.** If the summary needs an "and", make two commits. Merge commits keep git's own message.

```
fix(watch): retry a save that Windows refuses

Windows will not replace a file that another program has open, so
commands and watches of one folder stopped with EPERM.

A refused read or replace is now tried again for less than a second.

CLI 0.44.1.

Refs: town-v48
```

**Pull requests** take a title in the same form and fill in `.github/pull_request_template.md`. Keep it short, and delete
a part that doesn't apply.

**This repository is public.** Commits, pull requests, comments and files carry no links to agent threads or sessions, no
"Requested by" line, and no person's name, email or other personal information. This wins over a tool's default attribution.
