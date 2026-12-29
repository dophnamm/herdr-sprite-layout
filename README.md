# herdr-sprite-layout

Personal Herdr layout. It keeps the look of Herdr's own `main` layout (Herdr 0.1.21) and changes these things:

- Each space in the sidebar shows an 8×8 pixel sprite in its color instead of the color dot. Option-click a sprite to step to the next one.
- A space with more than one terminal (after `ctrl-shift-o` / `ctrl-shift-e` splits, or in other tabs) lists them under its row: terminal ID or pane name, then the program. Click one to focus it.
- In the Agents list, an agent shown with its helpers sits on one card in the main area's color, so the team reads as one group. The row you're on stays highlighted.
- A working Claude shows Claude Code's own orange glyph cycle (`·` `✢` `✳` `✶` `✻` `✽`) instead of the yellow ring spinner, in the Agents list, on its tab and at the right of its pane header. In the Agents list, a Claude helper under its agent shows the pixel Claude asterisk instead of the crab.
- The tab bar always shows **Files**, **Changes**, **History** and **Run** buttons on the right. Run carries a dot: blue while the run works, red when it needs you, green when it is done.
- With Software Factory's Phoenix installed, a **Phoenix** button follows Run. One click starts Phoenix if it is stopped and opens it in the browser. See [Phoenix](#phoenix).
- The Files panel shows VS Code's Helium folder and file icons, and opens Markdown files as formatted text. **Source** at the top right switches to the raw text.
- The right panel has a **History** tab (past Claude / Codex sessions, with Resume), drawn flat like Files and Changes.
- The right panel has a **Run** tab: the Software Factory (`/sf:run`) run of the space you're on, drawn as a graph from request to pull request. Parts that ran side by side get their own lane, and a failed check leads to its fix round in red. Click a step for its criteria, its terminal and its report.
- **Tickets**, above Spaces, lists the open Jira tickets assigned to you in the main area, by status, with their type (Epic, Story, Task, Bug, Sub-task) and what the run in the space of the same name is doing. A red dot means one of those runs needs you. Click a ticket for its description and comments; a space, tab or agent brings the terminals back.
- **Pull Requests**, below Tickets, lists the open GitHub pull requests you opened, by repository, with the review decision and CI state. Click one to open it in the browser.
- The sidebar is barer: no "Search or run" field (the palette keeps its shortcut), no footer with the machine picker and Settings button (Settings is `cmd-,`), and no agent count next to **Agents**.

The layout uses the `vscode-dark-plus` theme from `themes/`.

## Contents

| Path | What it is |
| --- | --- |
| `layouts/main-sprites.json` | Herdr `main` 0.1.21, cloned. The `sidebar-top`, `spaces` and `agents` blocks use `sheet-side-pixel`, the `sidebar-footer` block is removed, the `tabs` block uses `sheet-tabs-pixel`, the main block's pane header uses `sheet-pane-pixel`, the `files` block uses `files-pixel`, the `panel-body` stack adds `history` and `run`, `sidebar-tasks` and `sidebar-pull-requests` sit above the lists with their views in the `sheet-body` stack, and the root sets `theme: vscode-dark-plus`. |
| `mods/sheet-side-pixel/` | Herdr's `sheet-side` mod (0.1.21) with sprites in place of the space color dot, in the open list and the folded rail. Sprites are kept per space in shared `space.sprites`. |
| `mods/sheet-tabs-pixel/` | Herdr's `sheet-tabs` mod (0.1.21) with History and Run buttons, Files / Changes / History / Run shown whenever the layout has those panels, and the Phoenix button (`phoenix.js`, `phoenix.sh`). |
| `mods/sheet-pane-pixel/` | Herdr's `sheet-pane` mod (0.1.21), the pane header, with Claude Code's glyph cycle for a working Claude. |
| `mods/files-pixel/` | Herdr's `files` mod (0.1.21) with Helium icons (`icons.js` maps names and extensions to `icons/`) and a Markdown preview. |
| `mods/history-tools/` | History panel. With `props: { bare: true }` it draws flat, like Herdr's Files panel. Needs `python3`. |
| `mods/run-graph/` | Run panel. `run.py` reads the run's files on the space's machine and writes nothing, `model.js` turns them into steps and lanes, `main.js` draws them. Needs `python3`, and `gh` for pull requests. |
| `mods/jira-tasks/` | Tickets: the sidebar row (`props: { part: "item" }`) and the view. `jira.py` reads Jira through `curl` and also runs the setup. Needs `python3` and `curl`. |
| `mods/pull-requests/` | Pull Requests: the sidebar row (`props: { part: "item" }`) and the view. `github.js` reads GitHub through `gh` and holds the wording, grouping and search. Needs `gh`, signed in. |
| `themes/vscode-dark-plus.json` | The color theme. |
| `pixel-icons/` | Pixel Claude (a crab) and Codex program icons, shown on tabs, pane headers, the Agents list and the History panel's Claude rows. In the Agents list, a Claude helper under its agent shows the pixel Claude asterisk (`claude-asterisk.svg`) instead. |
| `programs.json` | Points `claude` and `codex` at `pixel-icons/`. `install.sh` merges these entries into your `programs.json` and keeps the rest. |
| `install.sh` | Copies the mods, layout, theme and pixel icons into `~/.config/herdr-app` (or `$HERDR_APP_HOME`) and runs `herdr-app check` on each mod. |

## Install or update

```sh
./install.sh
herdr-app do layout.switch '{"name":"main-sprites"}'
```

Run `./install.sh` again after pulling changes. It replaces only the folders and files this repo holds. `ctrl-shift-l` switches to another layout.

## The Run panel

- It finds the run of a space by the `sf.task` label on its terminals, then by the ticket or task id in the space's name, then by its worktree folder or branch. If none match it says so; it never falls back to the newest run.
- The factory folder is the `root` prop of the `run` block in the layout, else what a running agent was started with, else `$SF_ROOT`, else `~/Desktop/software-factory`, on the space's machine.
- A step follows every step that ended before it began. An agent ends when its report is written, so editing an old report later moves its end.
- A verdict comes from the report: a verdict line, or lines that open with a criterion number and say PASS or FAIL. A `blocking file:line` finding counts as a fail. If there is no verdict, or a line says both, the step says so instead of showing a pass.
- Green means every verdict passed and CI is green on the open pull requests, or they are merged. A failed, running or missing CI, or a `gh` error, never shows green.
- After Herdr restarts, the dot follows live agents at once; the rest (stopped, waiting for CI, done) may be missing or old until you open Run once.
- It reads again when an agent starts, stops or changes state, and every 10 seconds while shown (every minute while hidden). Pull requests are read at most once a minute.

## Phoenix

- The button needs Software Factory and the Phoenix it installs: `scripts/sf-phoenix` in the factory folder and `venv/sf-pins` in Phoenix's folder (`$SF_PHOENIX_DIR`, else `~/.local/share/sf-phoenix`). Without both there is no button. Install Phoenix once with `scripts/sf-phoenix start`.
- The factory folder is the `root` prop of the `run` block in the layout, else `$SF_ROOT`, else `~/Desktop/software-factory`, always on the computer the Herdr window runs on. Unlike the Run panel, it never takes the folder from an agent.
- A click starts Phoenix if needed, waits until its page answers, then opens the address `sf-phoenix` gives. Right-click a running Phoenix for **Stop Phoenix**.
- The dot is blue while it starts, green while its page answers, red when a start or stop failed; hover for the reason. No dot means it is stopped or does not answer.
- It checks every 15 seconds, so a start or stop in a terminal shows up by itself. While `sf-phoenix status` hangs or fails, the green dot follows the page itself. Phoenix keeps running after Herdr closes.
- In a narrow window the button shows its icon only, like its neighbours, and it is the first of them to go.
- It runs `sh` and `curl`, and `timeout` where it is installed, so a hanging `status` leaves no processes behind.

## Tickets

- Open Tickets and press **Set up Jira**, or run `python3 ~/.config/herdr-app/mods/jira-tasks/jira.py setup`. It asks for the address (Jira Cloud), your email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) (plain **Create API token**, not the one with scopes), tries them, then saves them in `~/.config/herdr-jira/netrc`, readable by you only. Delete that file to sign out.
- It only sends GET requests, from the computer the Herdr window runs on, every 5 minutes and when you open Tickets or click the time beside its title. The last list is kept in Herdr's `shared.json`, so it still shows when Jira is unreachable.
- Each ticket has an icon for its type; hover it for the name. A list with enough room also has a Type column. Search looks at keys, titles and types, so `story` or `epic` narrows the list.
- A ticket belongs to the space whose name holds its key.
- Keys: up and down, enter to open or close a ticket, escape to go back.
- Never commit the sign-in file or real tickets here.

## Pull Requests

- It uses the GitHub CLI's own sign-in: run `gh auth login` once. Without `gh` on the PATH, as when Herdr starts from the desktop, it looks in Homebrew's folders and `/usr/local/bin`. It stores no token and only sends queries, from the computer the Herdr window runs on, every 5 minutes, when you open the view with a list older than a minute, and on **Refresh**.
- The list holds the open pull requests you opened, in every repository. Repositories are in alphabetical order, the latest update first inside each.
- Only a passed CI shows green. **No checks** means GitHub has none for that pull request; **Unknown** means GitHub did not say.
- When a read fails, the text beside the title turns red and says why, and the last list stays, kept in Herdr's `shared.json`. It also says so when GitHub left something out of an answer.
- Search looks at repositories, numbers and titles. In a narrow list, review and CI shrink to dots; hover one for its text.
- Keys: up and down, enter to open a pull request in the browser, escape to go back.
- Never commit real pull request titles or repository names here.

## After a Herdr update

`sheet-side-pixel` and `sheet-tabs-pixel` are clones of Herdr 0.1.21 and do not follow Herdr's updates. To catch up, clone the new shipped mods (`herdr-app do mod.clone '{"name":"sheet-side","as":"sheet-side-pixel"}'` after removing the old folder) and reapply the small changes:

- `sheet-side-pixel/spaces.js`: import from `./sprites.js`, `spriteMark()` in `row()` and `compact()`, sprite assignment in `rows()`, `terminalRows()` and the `draw` / `drawAll` lists in `grouped()` (plus `export` on `appIcon` in `agents.js`).
- `sheet-side-pixel/agents.js`: in `rows()`, an agent shown with its helpers is wrapped in one `agent-team-…` card in the main area's color, and `subRow()` gives Claude helpers `claude-asterisk.svg` and draws its connector lines like `terminalRows()` in `spaces.js`. `mark()` takes the program and cycles `CLAUDE_FRAMES` for a working Claude.
- `sheet-side-pixel/main.js`: no `search()` and no search row in `top()` and `spaceList()`, no count in `agentsTitle()`, no `footer()` and no `"foot"` case. `menus.js` keeps the shipped `machines()` menu, which nothing opens any more.
- `layouts/main-sprites.json`, when you re-clone the layout: the `sidebar-top` and `agents` blocks' mod and the removed `sidebar-footer` block.
- `sheet-tabs-pixel/main.js`: the `enabled` list, the panel widths, the History and Run buttons, the Run dot (`runPip`), the Phoenix button and its popup (`phoenix.js`, `phoenix.sh` and `phoenix.svg` go back into the new folder), `CLAUDE_FRAMES` in place of the spinner for a working Claude, and `sheet-tabs-pixel` in the foot SVG paths and the hidden-tabs popup.
- Tickets and Pull Requests, in both clones: `openView()` / `leaveView()` in `sidebar.js`. `leaveView()` goes in the space, terminal and agent clicks of `sheet-side-pixel`; `sheet-tabs-pixel/main.js` shows the open view's tab (`VIEWS`) and watches the shown place at the top of `render()`. In the layout, the `sheet-body` stack holds `main`, `tasks` and `pull-requests`, and `sidebar-tasks` and `sidebar-pull-requests` sit under `sidebar-top`.
- `sheet-pane-pixel/main.js` (cloned from Herdr 0.1.21's `sheet-pane`): `CLAUDE_FRAMES` in place of the spinner for a working Claude.
- `files-pixel/main.js` (cloned from Herdr 0.1.21's `files`): `fileIcon()` / `folderIcon()` drawn with `image()` in `rows()`, `this.markdown` in `show()`, `follow()` for links, and the Source / Preview button and `TextView.markdown` in `render()`.
- Give the glyph cell a fixed width and no `line_height(n)`: a bare number there is read as rems, which pushes the glyph out of a tab.

## Sources and licenses

- `sheet-side-pixel`, `sheet-tabs-pixel` and `sheet-pane-pixel` are derived from Herdr's shipped `sheet-side`, `sheet-tabs` and `sheet-pane` mods.
- `files-pixel` is derived from Herdr's shipped `files` mod. Its icons and mapping come from [Helium Icon Theme](https://github.com/helgardferreira/vscode-helium-icon-theme) 1.0.0, MIT (see `mods/files-pixel/icons/LICENSE.md`).
- `pixel-icons/claude-crab.svg` (a pixel crab in Claude's orange) is drawn in this repo.
- `sprites.js`, the sprite drawings, `pixel-icons/codex.svg` and `pixel-icons/claude-asterisk.svg` come from [pilmokim/herdr-pixel-spaces](https://github.com/pilmokim/herdr-pixel-spaces), Apache-2.0 (see `LICENSE`).
- `history-tools` comes from [jmcarry/pixel-sessions](https://github.com/jmcarry/pixel-sessions). That repository does not declare a license for it, so ask its author before sharing this repo publicly.

The History panel reads local Claude and Codex transcripts at runtime. Never commit transcripts or indexes here.
