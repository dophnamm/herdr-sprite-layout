# herdr-sprite-layout

Personal Herdr layout: Herdr's `main` layout with pixel sprites for spaces in the sidebar and the History panel.

## Contents

- `layouts/main-sprites.json`: clone of Herdr `main`; the spaces block uses `pixel-spaces`, and the right panel stack adds `history-tools`.
- `mods/pixel-spaces/`: space sprites and Option-click cycling. Derived from Herdr's `spaces` mod and from [pilmokim/herdr-pixel-spaces](https://github.com/pilmokim/herdr-pixel-spaces) (Apache-2.0, see `LICENSE`).
- `mods/pixel-picker/`: sprites in the Go to picker. Derived from Herdr's `picker` mod and from [pilmokim/herdr-pixel-spaces](https://github.com/pilmokim/herdr-pixel-spaces) (Apache-2.0, see `LICENSE`).
- `mods/history-tools/`: History panel, derived from [jmcarry/pixel-sessions](https://github.com/jmcarry/pixel-sessions). That upstream repository does not declare a license for this component, so no license is granted here beyond what its author provides. Contact the upstream author before redistributing.

## Install

```sh
cp -R mods/pixel-spaces mods/pixel-picker mods/history-tools ~/.config/herdr-app/mods/
cp layouts/main-sprites.json ~/.config/herdr-app/layouts/
herdr-app do layout.switch '{"name":"main-sprites"}'
```

The History panel reads local Claude and Codex transcripts. Do not publish transcript data or indexes.
