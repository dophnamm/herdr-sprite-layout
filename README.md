# herdr-sprite-layout

Personal Herdr layout. It keeps the look of Herdr's own `main` layout (Herdr 0.1.21) and changes these things:

- Each space in the sidebar shows an 8×8 pixel sprite in its color instead of the color dot. Option-click a sprite to step to the next one.
- A space with more than one terminal (after `ctrl-shift-o` / `ctrl-shift-e` splits, or in other tabs) lists them under its row: terminal ID or pane name, then the program. Click one to focus it.
- In the Agents list, an agent shown with its helpers sits on one card in the main area's color, so the team reads as one group. The row you're on stays highlighted.
- A working Claude shows Claude Code's own orange glyph cycle (`·` `✢` `✳` `✶` `✻` `✽`) instead of the yellow ring spinner, in the Agents list, on its tab and at the right of its pane header. In the Agents list, a Claude helper under its agent shows the pixel Claude asterisk instead of the crab.
- The tab bar always shows **Files**, **Changes** and **History** buttons on the right.
- The Files panel shows VS Code's Helium folder and file icons, and opens Markdown files as formatted text. **Source** at the top right switches to the raw text.
- The right panel has a **History** tab (past Claude / Codex sessions, with Resume), drawn flat like Files and Changes.
- The sidebar is barer: no "Search or run" field (the palette keeps its shortcut), no footer with the machine picker and Settings button (Settings is `cmd-,`), and no agent count next to **Agents**.

The layout uses the `vscode-dark-plus` theme from `themes/`.

## Contents

| Path | What it is |
| --- | --- |
| `layouts/main-sprites.json` | Herdr `main` 0.1.21, cloned. The `sidebar-top`, `spaces` and `agents` blocks use `sheet-side-pixel`, the `sidebar-footer` block is removed, the `tabs` block uses `sheet-tabs-pixel`, the main block's pane header uses `sheet-pane-pixel`, the `files` block uses `files-pixel`, the `panel-body` stack adds `history`, and the root sets `theme: vscode-dark-plus`. |
| `mods/sheet-side-pixel/` | Herdr's `sheet-side` mod (0.1.21) with sprites in place of the space color dot, in the open list and the folded rail. Sprites are kept per space in shared `space.sprites`. |
| `mods/sheet-tabs-pixel/` | Herdr's `sheet-tabs` mod (0.1.21) with a History button, and Files / Changes / History shown whenever the layout has those panels. |
| `mods/sheet-pane-pixel/` | Herdr's `sheet-pane` mod (0.1.21), the pane header, with Claude Code's glyph cycle for a working Claude. |
| `mods/files-pixel/` | Herdr's `files` mod (0.1.21) with Helium icons (`icons.js` maps names and extensions to `icons/`) and a Markdown preview. |
| `mods/history-tools/` | History panel. With `props: { bare: true }` it draws flat, like Herdr's Files panel. Needs `python3`. |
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

## After a Herdr update

`sheet-side-pixel` and `sheet-tabs-pixel` are clones of Herdr 0.1.21 and do not follow Herdr's updates. To catch up, clone the new shipped mods (`herdr-app do mod.clone '{"name":"sheet-side","as":"sheet-side-pixel"}'` after removing the old folder) and reapply the small changes:

- `sheet-side-pixel/spaces.js`: import from `./sprites.js`, `spriteMark()` in `row()` and `compact()`, sprite assignment in `rows()`, `terminalRows()` and the `draw` / `drawAll` lists in `grouped()` (plus `export` on `appIcon` in `agents.js`).
- `sheet-side-pixel/agents.js`: in `rows()`, an agent shown with its helpers is wrapped in one `agent-team-…` card in the main area's color, and `subRow()` gives Claude helpers `claude-asterisk.svg` and draws its connector lines like `terminalRows()` in `spaces.js`. `mark()` takes the program and cycles `CLAUDE_FRAMES` for a working Claude.
- `sheet-side-pixel/main.js`: no `search()` and no search row in `top()` and `spaceList()`, no count in `agentsTitle()`, no `footer()` and no `"foot"` case. `menus.js` keeps the shipped `machines()` menu, which nothing opens any more.
- `layouts/main-sprites.json`, when you re-clone the layout: the `sidebar-top` and `agents` blocks' mod and the removed `sidebar-footer` block.
- `sheet-tabs-pixel/main.js`: the `enabled` list, the panel widths, the History button, `CLAUDE_FRAMES` in place of the spinner for a working Claude, and `sheet-tabs-pixel` in the foot SVG paths and the hidden-tabs popup.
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
