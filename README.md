# Kite Lite

A small Windows app that runs coding agents side by side in one window. Claude Code, Codex, Gemini CLI, OpenCode and
PowerShell each get a real terminal, and you can see which one is waiting for you.

It is written in Rust and shows its page in WebView2, the browser engine that comes with Windows 11. There is no Electron,
no Node server and no open port.

![Kite Lite with four terminals. One asks a question and offers Allow once and Deny](docs/screenshot.webp)

## Download

**[Download KiteLite-Setup.exe](https://github.com/xMrLeen/Kite-lite/releases/latest/download/KiteLite-Setup.exe)** for 64-bit Windows, open it and
follow the steps. It installs for your Windows user only and needs no administrator rights. You remove it in the Windows settings
under *Apps*.

Prefer no installer? [KiteLite-portable.exe](https://github.com/xMrLeen/Kite-lite/releases/latest/download/KiteLite-portable.exe) is the app as a single
file. Older versions are under [Releases](https://github.com/xMrLeen/Kite-lite/releases).

Windows may warn that it does not know the publisher, because the files are not signed. Choose *More info*, then *Run anyway*.

## What it does

- **Terminals:** one grid of terminals per project folder. Any terminal can fill the window. *Resume* continues an agent's
  last session.
- **Needs you:** when an agent asks for permission, its answers appear as buttons under its terminal (Allow once, the
  agent's own "don't ask again" option, Deny). There is a warning when the command deletes recursively, force pushes, publishes or does something similar. The warning is a
  list of patterns and does not catch everything, so read the command. A button only answers if the screen still shows the
  question you read.
- **Agents:** every agent of every project in one list, with the same buttons.
- **Tasks:** To do, Doing, Done. *Start* opens an agent with the task's text.
- **Changes:** what differs from the last Git commit, file by file.
- **Ask all:** sends one message to every running agent in a project. Agents that are waiting on a question are skipped.

You can drop a folder onto the window to open it as a project, or drop files onto a running terminal to type their paths.

The terminals end when the app quits. It asks first if any are still running. After a restart they stay asleep until you
start them again.

## Requirements

To run it:

- Windows. It is developed on Windows 11 and has not been tested on other versions.
- The Microsoft Edge WebView2 Runtime. Windows 11 already has it.
- The agent CLIs you want to use, installed and on your `PATH`. Agents that are not found are shown as not installed.
- Git, for the Changes view.

To build it yourself:

- [Rust](https://rustup.rs) 1.92 or newer
- The Visual Studio C++ build tools ("Desktop development with C++")

## Build

```
cargo build --release
```

The app is then at `target\release\KiteLite.exe`. It is a single file, you can move it anywhere.

GitHub builds the installer: [release.yml](.github/workflows/release.yml) tests the app, packs it with Inno Setup, installs and starts it
once, and publishes it when a tag like `v0.1.0` is pushed. Raise the version in `Cargo.toml` first.

## Use

1. Start Kite Lite and choose a project folder.
2. Choose an agent. It starts in that folder.
3. Add more with **New agent**, or wake an old one with **Resume**.

Settings has the theme, the text size, the main agent and extra command line options for each agent.

Projects, tasks and settings are saved in `%APPDATA%\KiteLite`. Delete that folder to start over.
Kite Lite was called Chorus Lite until version 0.1.0; projects and settings from then are taken over.

## Keys

| Keys | Does |
|---|---|
| `Ctrl+K` | find commands, projects and agents |
| `Ctrl+1` to `Ctrl+4` | Terminals, Agents, Tasks, Changes |
| `Ctrl+Shift+T` | new agent |
| `Ctrl+Shift+F` | full size |
| `Ctrl+Shift+W` | close |
| `Ctrl+Shift+[` and `Ctrl+Shift+]` | previous or next terminal |
| `Ctrl+Shift+A` | ask all |
| `Ctrl+Shift+B` | show or hide the sidebar |
| `Shift+Enter` | new line in the agent's input |
| `Ctrl+C`, `Ctrl+V` | copy the selection, paste |
| Right click | copies the selection, or pastes if nothing is selected |

## Memory

Measured on the author's PC on 2026-12-22, with a build from before this public version. It has not been measured again
since. Private memory, app and WebView2 together:

| State | Memory | CPU time in 10 idle seconds |
|---|---|---|
| Just started | 85 MB | 0.016 s |
| 4 PowerShell terminals | 111 MB (220 MB with the 4 shells) | 0.016 s |

The agents use their own memory on top of this.

It stays small because nothing polls while nothing happens: the status check only runs while a terminal is printing, and
terminals from the last session are not started until you ask for them.

## Tests

```
cargo test
node --test test/status.test.js
```

The second one needs Node.js. The app itself does not.

For trying things out, `CL_HOME` moves the data folder, `CL_WINDOW_AT=-4000,0` puts the window off screen, and
`CL_BROWSER_ARGS=--remote-debugging-port=9467` opens the page to a debugger. That last one lets any program on the PC
control the app, so do not leave it on.

## Where things are

| Path | What |
|---|---|
| `src/main.rs` | the window, the page, and messages between them |
| `src/pty.rs` | terminals (ConPTY) and their output |
| `src/agents.rs` | finds each CLI and starts it, where possible without a shell in between |
| `src/work.rs` | Git changes and saved state |
| `ui/app.js` | the page: terminals, agents, tasks, changes, dialogs |
| `ui/status.js` | reads an agent's state from its terminal screen |
| `ui/vendor/` | xterm.js and its add-ons |
| `ui/icon.ico`, `ui/icon.png` | Kite's logo, drawn by `tools/mark-icons.js` in [Kite](https://github.com/xMrLeen/Kite) |
| `tools/licences.py` | collects the licences of the crates for the installer |
| `installer/` | Inno Setup script, its test and the release text |

## Licence

Copyright (C) 2026 Mr. Leen (xMrLeen). Kite Lite is free software under the
[GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only). In short:

- You can use it for free, read the code and change it.
- If you pass it on, changed or not, you have to pass on the source code under the same licence. This also counts when others
  use your changed version over a network.
- There is no warranty.

Please don't sell it. This is a request from me and not an extra rule: the AGPL itself allows charging money, as long as the
source code stays open.

`ui/vendor` holds [xterm.js](https://github.com/xtermjs/xterm.js) and its fit, web-links and webgl add-ons. They are under the MIT
licence, and their licence texts are in that folder. The licences of the Rust crates are in `THIRD-PARTY.txt` next to the installed
app.

Kite Lite is an independent project. It is not made or endorsed by Anthropic, OpenAI, Google or the makers of OpenCode.
