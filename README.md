# PlainTodo

A local-first personal to-do web app with plain-English task parsing, deadline + priority sorting, and an automated 10:00 PM rollover that builds a prioritised Morning Plan.

## Features

- **Plain-English Input**: Add tasks naturally (e.g. `call CA Friday 4pm, high`, `pay bill tomorrow 10am, med`, `read chapter 4 tonight, low`) with live parsed preview.
- **Automatic Sorting**: Active tasks sort by deadline (`dueDate` + `dueTime`) and priority (`High` → `Medium` → `Low`).
- **10:00 PM Nightly Rollover & Morning Plan**: Every night at 10:00 PM local time (and on reopen if missed), unfinished tasks roll over to tomorrow and generate a prioritised Morning Plan (`Top Focus`, `Timed Commitments`, `Up Next`). You can also trigger it on demand via **Run 10pm Rollover Now**.
- **Interactive & Mobile-First UI**: Bright glass HUD theme with responsive date/time quick-schedule sheet, tap-to-cycle priority badges, edit modal, undo toast, and JSON backup export.
- **Local Storage**: All data persists locally in browser `localStorage` with zero external dependencies.

## Run Locally

Requires Node.js (v18+):

```bash
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173).

Because the frontend uses pure static HTML/CSS/ES modules (`index.html`, `styles.css`, `src/`), it also works directly on **GitHub Pages** from the repository root.

## Run Tests

```bash
npm test
```
