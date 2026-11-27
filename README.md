# Herdr Handlr

Run your [Herdr](https://herdr.dev) agents and do everything around them in **one VS Code window**.

Herdr keeps your coding agents (Claude Code, Codex, Kiro, Cursor Agent, Copilot, Gemini, MiniMax Code and more) running in its terminal multiplexer. Herdr Handlr brings its spaces, agents and shells into VS Code, so the editor around them is the real one.

![Herdr Handlr: a Herdr space in VS Code, with its agents as terminal tabs, the files they changed, and the Herdr Handlr sidebar on the right](docs/images/vscode.png)

## Why Herdr Handlr

- **One window instead of a stack of plugins and windows.** No need to add separate Herdr plugins for a file explorer, a web UI or a git reviewer, or to juggle a terminal and several VS Code windows. Switch a space and its folder, files, Source Control, diffs and every agent and shell (as terminal tabs) are right there.
- **Everything VS Code can do, next to your agents.** Your extensions, language servers, debuggers, notebooks, Markdown preview, image and PDF viewers, and side-by-side diffs work on the files your agents are changing.
- **Agent usage in one place.** Plan limits for Claude Code, Codex, MiniMax Code and Kiro side by side: 5-hour and weekly windows with reset times, tokens in the current session, and Kiro credits. Every bar shows the same thing - how much of your plan is left, or how much you've used (`herdr.usageDisplay`) - with the same colours either way.
- **Terminal tabs that behave like Herdr.** Drag to select and copy, scroll Herdr's scrollback, and keep tabs and Herdr in sync: **+** and **Split** create panes, renames go both ways, and closing a tab closes it in Herdr (it asks first for agents). **Find (⌘F) searches the pane's whole history** with every match highlighted and a list to jump through; drag past the edge to keep selecting, Backspace or typing replaces a selection on the line you're typing, Option+click moves the cursor, ⌘+click opens `file:line`, and Shift+PageUp / ⌘Home / ⌘End scroll the history. Handlr windows in several editors can share a session: a pane another window or `herdr attach` is using stays visible read-only, says who has it, and typing takes it back.

**From Herdr's terminal to VS Code in one keystroke.** The companion [Herdr plugin](#the-herdr-plugin) opens the space you're on, with its folder and every agent and shell as a tab:

![The same Herdr space, in Herdr's terminal and in VS Code. The Herdr Handlr plugin's Open in editor key (ctrl+b, then shift+E) takes you from one to the other](docs/images/terminal-to-vscode.png)

**The sidebar** shows what every agent is doing, what each agent's plan has left, who is waiting for you, and each space's git state:

![The Herdr Handlr sidebar: agent counters, usage for Claude Code, Codex and Kiro, a Needs you list with the end of each agent's screen, and spaces with their branch and changes](docs/images/sidebar.png)

<sub>Images from a demo session (`docs/screenshots`): real Herdr and the real sidebar, with made-up repos, agent screens and usage numbers.</sub>

Works in **VS Code, Cursor, Kiro and Positron** on **macOS and Linux**. A community project, not affiliated with Herdr.

## Features

- **Spaces & Agents sidebar**, live from Herdr: each space is a card with its branch and changes; agents show a colored status (working, blocked, done, idle), time in state and a one-line summary of what they last said. **Needs you** lists blocked and done agents with a preview of their screen. **Shells** show what is running, or the last command and its output.
- **Switch spaces**: click one to swap its folder into the window (Explorer, Search and Source Control follow) and open its agents and shells as tabs, most urgent first. Put agents and shells side by side with `herdr.terminalLocation` = `editorSplit`.
- **Create from the editor**: new spaces (a folder or a new git worktree), new tabs with a shell or an agent; the terminal **+** creates Herdr tabs in the Handlr window. Rename and close in Herdr.
- **Usage**: Claude Code, Codex, MiniMax Code and Kiro plan limits (5-hour and weekly windows, reset times, Kiro credits) while their agents run.
- **Review changes**: an agent's diffs, offered when it finishes. With worktrees, you pick the checkout to read (the main one or a worktree) and see a branch's commits before they are merged.
- **Follow mode**: switch spaces in Herdr's terminal and the Handlr window follows.
- **When Herdr isn't running**: says why (not installed, not running, crashed, incompatible), starts it in the background on request, and reconnects when it's back.

## Requirements

- Legacy Herdr 0.9 (socket protocol 22) or [herdr-core](https://github.com/herdrdev/herdr-core) (tested with 0.1.21). Run the server on the same machine as the extension. With Remote-SSH, the extension runs on the server next to Herdr.
- macOS or Linux.

## Get started

1. Install **Herdr Handlr**: download the `.vsix` from [Releases](https://github.com/kedasy/vscode-herdr-handlr/releases) and run `code --install-extension herdr-handlr.vsix` (or `cursor`, `kiro`, `positron`). It is a fork of [Herdr Cockpit](https://github.com/sriharirao92/vscode-herdr-cockpit) (MIT), published under its own name.
2. Choose **Herdr: Backend** in Settings and reload the window if you changed it. Run the selected server or click **Start Herdr** in the sidebar.
3. Run **Herdr Handlr: Set Up Handlr Window**. The Handlr window's first folder (`~/.herdr-handlr`) never changes, so switching spaces never restarts your extensions.
4. Click a space.

The **Get started with Herdr Handlr** walkthrough covers the same steps (Command Palette: **Welcome: Open Walkthrough…**).

**Can't see the sidebar?** In Cursor the activity bar is a row of icons across the top of the sidebar, and Herdr Handlr may be behind the **⌄** arrow at its end. The Command Palette always works: **Herdr Handlr: Focus on Spaces & Agents View**.

## Using herdr-core

Set `"herdr.backend": "herdr-core"` in VS Code User Settings and choose **Reload Window**. Use `"herdr.backend": "herdr"` to switch back.

Handlr groups Core's live local terminals by their starting directory and opens them in the terminal panel by default. You can open their folders, create and attach terminals, and rename or close individual terminals. Agent status comes from the program's status reports. **Find** opens the terminal's available output in a searchable editor.

The companion plugin, follow mode, and Herdr-managed worktrees require the legacy backend.

## Tasks in Handlr

Turn on **Herdr › Tasks Enabled** in VS Code Settings. Handlr uses an existing `htask` or downloads a verified [herdr-tasks](https://github.com/husniadil/herdr-tasks) helper into its own extension storage on macOS and Linux. Set `herdr.tasksBinaryPath` to use a specific executable. Turning the setting off hides the view and preserves your tasks.

Open **Tasks** in the Handlr sidebar or choose **Open Tasks for This Space** from a Space’s context menu. It follows the Space you select in Handlr. In a regular VS Code window, it can also show the open repository. Git worktrees share their repository's board. Use **New Task** to add a backlog item and **Refresh Tasks** to see updates from agents. Select an item to read its details. Right-click an item in **In Review** to approve it or send it back with feedback.

## The Herdr plugin

Working in Herdr's terminal? The companion plugin jumps from Herdr to the editor:

```bash
herdr plugin install kedasy/vscode-herdr-handlr/plugin
```

- **Open in editor**: the space and pane you're on, in the Handlr window.
- **Open selected file in editor**: select `src/app.ts:42:7` (or `app.py", line 12`, `file.ts(42,7)`, `file.ts#L42`) in any pane.
- **Review changes in editor**, **Status**, and **Set up editor** (finds your editors, installs the extension, offers keybindings).

See [plugin/README.md](plugin/README.md).

## Settings

All settings start with `herdr.`; the guide (`?` in the sidebar) lists them. Most used:

| Setting | |
|---|---|
| `herdr.terminalLocation` | `editor`, `editorSplit` (agents left, shells right) or `panel` |
| `herdr.autoAttachShells` | Also open plain shells when switching spaces |
| `herdr.closeTabInHerdr` | Closing a tab's X closes it in Herdr: `ask` (idle shells close at once; agents and busy shells ask), `always`, `never` |
| `herdr.offerHubOnStartup` | Offer to open Herdr Handlr when a window opens: `emptyWindows` (default), `allWindows`, `never` |
| `herdr.startServer` | Start Herdr when the Handlr window opens: `ask`, `always`, `never` |
| `herdr.backend` | Server to use: `herdr` (default) or `herdr-core` |
| `herdr.binaryPath`, `herdr.socketPath` | Overrides for the legacy Herdr binary and socket |
| `herdr.coreBinaryPath`, `herdr.coreSocketPath` | Overrides for the herdr-core binary and socket |
| `herdr.usageDisplay` | What the Usage bars show: `remaining` (default) or `used` |

## Privacy and security

Nothing leaves your machine. Herdr Handlr talks to your local Herdr server, runs read-only git in trusted windows, and reads usage from your agents' local files (never credentials). See [SECURITY.md](SECURITY.md).

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). `npm test` needs no editor.

## License

[MIT](LICENSE). Agent logos: see [media/THIRD_PARTY_NOTICES.md](media/THIRD_PARTY_NOTICES.md).
