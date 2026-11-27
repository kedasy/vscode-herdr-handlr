# Changelog

Herdr Handlr (the editor extension) and its Herdr plugin (`plugin/`) are released together from this repository.
Versions up to 0.1.2 were published as **Herdr Hub** (`sriharirao.herdr-hub`) and up to 0.2.6 as **Herdr Cockpit**
(`sriharirao.herdr-cockpit`). This fork starts at upstream's 0.2.6: everything after it is released here as
**Herdr Handlr** (`kedasy.herdr-handlr`), first as 0.5.0. The entries below describe the product under the name it had then.

## 0.5.0 (2026-11-26)

Everything since upstream's 0.2.6, in one release: the rename, the herdr-core backend, review changes in any
worktree, MiniMax Code, a Tasks view, and the sidebar's new tooltips and completions.

### Renamed to Herdr Handlr

- **Renamed to Herdr Handlr.** The extension is now **Herdr Handlr** (`kedasy.herdr-handlr`, was `sriharirao.herdr-cockpit`), the Herdr plugin is `kedasy.vscode-herdr-handlr` (was `sriharirao.vscode-herdr-cockpit`), and the repository is [kedasy/vscode-herdr-handlr](https://github.com/kedasy/vscode-herdr-handlr) - a fork of [sriharirao92/vscode-herdr-cockpit](https://github.com/sriharirao92/vscode-herdr-cockpit). The MIT license is unchanged, with the original copyright kept.
- The deep links the plugin opens use the new extension id (`vscode://kedasy.herdr-handlr/...`), and the plugin installs the extension from the new repository.
- The data folder is now `~/.herdr-handlr` (was `~/.herdr-cockpit`). A folder from an earlier name is still recognized, so an existing setup keeps working.
- Install the plugin with `herdr plugin install kedasy/vscode-herdr-handlr/plugin`. Its settings move with the plugin id: `review_on_done` has to be set again.
- The `herdr.*` command ids and settings keys are unchanged, so existing keybindings keep working.

### The herdr-core backend

- **A second backend: herdr-core.** The extension can talk to the local herdr-core server next to the legacy Herdr one; pick it with the new setting `herdr.backend` (`herdr` or `herdr-core`). `herdr.coreBinaryPath` and `herdr.coreSocketPath` point it at a specific binary or socket - the default Windows named pipe is found on its own.
- Core terminals stream straight into VS Code's own terminal rendering and scrollback, without the legacy headless screen parser on the extension host's input path. Output and stream credits are batched per event-loop turn, so typing and scrolling stay smooth.
- In the sidebar, Core's live terminals are grouped by their starting directory and an agent's status comes from the program's own status reports. A Core preview reads only the current screen, so gathering one never scrolls a live full-screen terminal.
- Find in a Core terminal opens its output in a searchable editor.

### Review changes in any worktree

- **Review changes picks the checkout.** When a repository has worktrees, **Review changes** first asks which checkout to read: the main checkout (your space's directory) or the worktrees of the current session. A worktree also shows what its branch adds on top of the main checkout's branch - the commits and the files they changed - so a branch can be read before it is merged. The diffs are the branch against the commit it forked from, the way a pull request shows them.
- **Review changes from a terminal tab.** Right-click a Herdr tab (or its title) and choose **Review Changes in This Terminal**: the same checkout picker, for that pane's folder.
- **The checkout list only shows this session's worktrees.** A repository can hold hundreds of worktrees left behind by earlier runs, which made the list unusable. It now offers the main checkout and the worktrees of the *current* Herdr session: the ones Herdr manages, the ones a pane of this session is working in, and the ones created while the session has been running (the agents create those themselves, outside Herdr). The leftovers of earlier sessions stay out, and the session's worktrees are listed newest first.
- **Review changes follows the agent.** Asking for an agent's changes now reads that agent's own screen to see which worktree it works in - Codex shows it in its status bar, other agents mention the path when they read or edit a file in it - and offers that worktree and the main checkout, not the worktrees of the other agents. With many agents running side by side, you get the one you asked about.

### MiniMax Code

- **MiniMax Code** (`mcode`) in the agent list, next to Claude, Codex and Kiro. Herdr doesn't know this agent, so the extension starts the command itself: in the pane of a new tab with the legacy Herdr backend, and as the program of the terminal with the herdr-core backend. When the CLI isn't on this machine, Handlr says so and offers to install it.
- The sidebar's **New tab** and **New space** now start the chosen agent with the herdr-core backend (they used to open a plain shell).
- **MiniMax usage in the sidebar's Usage section**, at the top like Codex: how much of the 5-hour and the weekly plan window you've <b>used</b>, with the reset countdown. Every bar reads the same way (the share used, blue below 60% and red from 85%); MiniMax reports what is left, so Handlr turns its numbers around. MiniMax keeps those numbers on its servers, so Handlr asks MiniMax for them the way the CLI's `/status` does: it reads the access token the CLI logged in with and sends it to MiniMax's own API. Nothing else is sent and no token is stored, so the setting `herdr.minimaxUsage` is off until you turn it on.
- **MiniMax stays in the Usage list.** The plan numbers only exist on MiniMax's servers, so the sidebar used to drop MiniMax from Usage whenever the check failed - most often because the CLI's access token expired while you were away (the CLI refreshes it the next time you use MiniMax Code, which is why the entry came back then). Now the last numbers stay, marked as old, with the reason underneath ("MiniMax rejected the CLI's access token"), and a failed check is retried every minute instead of every 5.
- **The Usage bars can show what's left.** New setting `herdr.usageDisplay`: `remaining` (the default) shows how much of each plan window is left, `used` shows how much of it you've used. It applies to every agent in the section. The colours always follow how much you've used - blue below 60%, orange from 60%, red from 85% - so a model that has run out is red in either mode.

### The sidebar

- **A finished agent can be dismissed.** Clicking a completed agent in **Needs You** dismisses that completion persistently and shows it as idle. Focusing or interacting with a completed agent in a Herdr terminal tab dismisses its Done card too; a later completion can still appear as a new card.
- **The status bar counts idle agents** and treats dismissed completions as idle. Clicking it skips dismissed completions and jumps to the highest-priority agent that still needs attention.
- **The sidebar's own tooltips.** The browser's `title` tooltips took a second or more to show up; the sidebar draws its own instead, on agents, shells, spaces, the git line, the buttons and the Usage section. It waits before it appears, so it doesn't flash up while the pointer moves across the sidebar, and it follows the pointer (flipping over near the edge).
- **The Usage tooltips say what's left or used.** Hovering an agent's name, one of its bars, or a chip in the folded Usage summary gives the numbers for every window: the share the bars show (what's **left**, or what you've **used**, following `herdr.usageDisplay`), the other share, when the window resets, and how fresh the numbers are.
- The Usage tooltips count down to the reset ("resets in 1h 43m") instead of showing the date and time, like the reset symbol next to the bar does.
- Icon-only buttons and dots keep their name for screen readers, so nothing lost its label.

### Tasks (experimental)

- **A Tasks view for the project you're in.** The tasks of the current space's repository, grouped by status (backlog, in progress, in review, done, cancelled), with a task's details - description, validation, report, evidence, feedback - in an editor you can search and share. New tasks, **Approve** and **Send back** work from the view.
- Off by default: `herdr.tasksEnabled` turns the view on (it needs a trusted workspace) and installs the `htask` helper when needed; `herdr.tasksBinaryPath` points at your own copy. **Open Tasks for This Space** opens it for the space you're in.

## 0.2.6 (2026-10-19)

- **A tab whose pane is taken over stays live.** Herdr lets one client control a pane. When another one takes it (a Cockpit window in another editor, `herdr attach`), the tab used to end with "the stream ended (terminal attach taken over)". Now it keeps showing the pane, read-only, with a note on its bottom row saying who has it ("Kiro is using this pane · type here to take it back"). The first key you press takes control back, without sending that key. Selecting and copying still work.
- A notification says which panes another client took, with **Take Back** (`herdr.notifyOnTakeover`). Cockpit windows record the panes they take in `~/.herdr-cockpit/claims`, since Herdr doesn't say who has a pane; other clients show as "another Herdr client".
- Cockpit windows in several editors can follow Herdr together: following a space switch, a pane another window already has stays with it and shows read-only, instead of the windows taking panes from each other.

- **Delete selected text.** Select part of the line you're typing in a terminal tab (a shell command, or the input of Claude Code or Codex) and press Backspace or Delete to erase it. One line at a time.
- **Selecting scrolls.** Drag past the top or bottom of a terminal tab and it scrolls the pane's scrollback, selecting as it goes (faster the longer you hold), for as long as you hold it there. It also works in full-screen programs that scroll themselves (less, an agent's transcript). The copied text includes the rows that scrolled away.

- **Find in the whole history** (⌘F / Ctrl+F in a Herdr tab). Searches everything Herdr keeps for the pane, not just the screen: a bar with the count, every match highlighted, Enter / ↑ for older and ↓ for newer (⌘G / ⇧⌘G, F3 / Shift+F3), each one scrolled to the middle. Tab lists every matching line to filter and jump. Smart case, `/regex/`.
- **Typing replaces a selection** on the line you're typing; **Option+click** moves the cursor there; **Shift+click** extends a selection.
- **Scroll the history from the keyboard**: Shift+PageUp / PageDown, ⌘Home / ⌘End (Ctrl+Home / End).
- **Open Terminal Output in Editor**: the pane's whole history as a document (right-click in the tab, or the Command Palette).
- **⌘+click a file path** printed in a pane (`src/app.ts:42`) to open it at that line, beside the tab; paths resolve from the pane's folder.

- **Busy and recent spaces first.** The sidebar puts spaces with an agent working or waiting on you at the top, then the most recently active ones (an agent changed state, or you switched to the space). Remembered across reloads; `herdr.spaceOrder` = `herdr` keeps Herdr's order.
- The bottom of the sidebar shows the versions: **Herdr Cockpit v0.2.6 · Herdr 0.9.3**.

## 0.2.1 (2026-10-08)

- README and store page: images of moving from Herdr's terminal to the same space in VS Code with the plugin, the Cockpit window, and the sidebar (from a demo session; `docs/screenshots/render.sh` rebuilds them).
- Release workflow: Open VSX Trusted Publishing when the repository variable `OVSX_TRUSTED_PUBLISHING` is `true` (see RELEASING.md).

## 0.2.0 (2026-10-08)

- **Renamed to Herdr Cockpit.** Another Herdr plugin is already called "Herdr Hub", so the extension is now **Herdr Cockpit** (`sriharirao.herdr-cockpit`, a new Marketplace listing: uninstall Herdr Hub and install Herdr Cockpit) and the Herdr plugin is **Herdr Cockpit for VS Code** (`sriharirao.vscode-herdr-cockpit`; install with `herdr plugin install sriharirao92/vscode-herdr-cockpit/plugin`). The repository is `sriharirao92/vscode-herdr-cockpit`. The "hub window" is now the **Cockpit window**.
- Settings (`herdr.*`) carry over. Files move to `~/.herdr-cockpit`; a Cockpit window set up before the rename (`~/.herdr-hub`) is still recognized, and the Claude plan-limits status line set up before it keeps working.
- README, store and plugin descriptions lead with what it's for: one VS Code window instead of several Herdr plugins and windows, every VS Code extension next to your agents, and agent usage across Claude Code, Codex and Kiro.
- Release workflow: publishes to the Marketplace with Microsoft Entra ID (personal access tokens stop working on 2026-12-01; see RELEASING.md), re-runs are safe, and actions are pinned and kept current by Dependabot.

## 0.1.2 (2026-10-06)

- A window opened without a folder (a new window, or the editor's first launch) offers **Open Herdr Hub**, which turns it into the hub window (`herdr.offerHubOnStartup`: `emptyWindows`, `allWindows`, `never`). It stays quiet when Herdr isn't installed or a hub window is already open.
- Opening a space closes the editor's Welcome page, and the hub window opens without one (`workbench.startupEditor` = `none` for the hub workspace, unless you set it).
- Help page: a Getting started section, and coverage of Split Terminal, tab renames, closing tabs in Herdr and copy feedback.

## 0.1.0 (2026-10-06)

First public release. Tested with Herdr 0.9.3 on macOS: in VS Code by hand and with an automated real-editor test, in Positron by hand, and started in Cursor. Kiro installs it but hasn't been tried by hand yet. Unit tests run on macOS and Linux.

### Extension
- **Links from Herdr**: `<editor>://sriharirao.herdr-hub/open|review|file`, used by the Herdr plugin. Links act in the hub window; a link that reaches another window is handed over to it (and the hub window is created or focused).
- **Get started walkthrough**: connect to Herdr, open the hub window, find the sidebar, install the Herdr plugin, plan limits, the guide.
- **Install the Herdr Plugin** command.
- **Agents left, shells right**: `herdr.terminalLocation` = `editorSplit`.
- Terminal tabs show just their name in any saved or untitled workspace you've switched spaces from, not only the hub window.
- **Terminal tabs work like the Herdr TUI**: Herdr Hub draws each tab from Herdr's live stream of the pane (instead of running `herdr attach` in it). Drag, double-click or triple-click selects and copies, with a "Copied to clipboard" note; the wheel scrolls Herdr's scrollback; a click goes to the program in the pane (Herdr 0.9.2+). The terminal "+" opens the same kind of tab.
- **Tabs and Herdr stay in sync**: closing a tab with its X closes the pane in Herdr (`herdr.closeTabInHerdr`: idle shells at once; agents, busy shells and a space's last tab ask first). Switching spaces and closing the window only detach. Verified in a real VS Code by `npm run test:vscode`.
- **Split Terminal** on a Herdr tab splits that pane in Herdr (same Herdr tab); **renaming** a tab renames the pane (or agent) in Herdr, and Herdr renames update the tab without taking focus.
- Herdr tabs stay in one editor group (the one already showing them, else the last one used) instead of following the active group.
- Tested with Herdr 0.9.3 (protocol 22, unchanged from 0.9.1).
- Clicking a space outside the hub window asks first: **Open Hub Window** (the space and pane open there) or **Use This Window** (remembered per window). A window with no folder goes straight to the hub window.
- **Linux**: Herdr, git and Codex are found in Linux install locations (`~/.local/bin`, Linuxbrew, `/usr/bin`, Nix, Snap); help shows Ctrl+Shift+P on Linux.
- **Remote**: the extension runs where your workspace is (`extensionKind: workspace`), so with Remote-SSH it runs on the server next to Herdr.
- Publisher is now `sriharirao` (extension id `sriharirao.herdr-hub`). Uninstall the earlier `srihari-local.herdr-hub` build.

### Plugin (new)
- **Open in editor**, **Open selected file in editor** (`path:line:col`, `path(line,col)`, `path#L42`, Python tracebacks), **Review changes in editor**, **Status** and **Set up editor** actions.
- Setup finds VS Code, Cursor, Kiro and Positron (and VS Code Insiders, VSCodium, Windsurf), installs the extension, and can add Herdr keybindings.
- Optional: open an agent's changes when it finishes (`review_on_done`).

## 0.0.26
- Herdr not installed, not running, crashed or incompatible: each has its own screen; **Start Herdr** runs the server in the background; reconnects with backoff and offers to reopen the space's tabs when Herdr is back. Setting `herdr.startServer`.
- Started servers get a terminal-like environment, so Kiro's shell integration no longer hides agents.
- Live updates: agent status changes now arrive as events (they silently fell back to polling before).
- The hub window opens the sidebar the first time (Cursor hides extension icons behind an overflow menu).

## 0.0.20
- Git safety fails closed: no lazy fetches, no hooks, every repository-defined filter disabled; git runs only in trusted windows.

## 0.0.19
- Repository-defined programs (clean filters, gpg) can't run from the sidebar's git calls.
- Help page: header, privacy and troubleshooting sections.

## 0.0.18
- Renamed from Herdr Bridge to Herdr Hub. Tidier header. `herdr.binaryPath` and `herdr.socketPath` are machine-scoped.

## 0.0.2 – 0.0.17
- Sidebar of spaces, agents and shells with live status, shell activity, agent logos, usage (Claude Code, Codex, Kiro), create/rename/close spaces and tabs, the terminal **+** creating Herdr tabs, follow mode, the hub window and a help page.
