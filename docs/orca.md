# Orca Quick Commands for Resources

[Development guide](development.md) · [Build prerequisites](development.md#build-and-launch) · [Live development](development.md#live-development)

In the ResourcesExtension worktree you want to test, open the arrow beside the Quick Commands button in Orca's tab bar. The button may show **Build** even when all four commands are available. Choose **Debug (HMR)** for the VS Code extension or **Preview UI** for a browser preview with sample data.

| Quick Command | Command in the selected worktree | What it does |
| --- | --- | --- |
| Build | `pnpm run build` | Build the extension and its supporting assets in `dist/`. |
| Debug (HMR) | `pnpm dev` | Open a VS Code Extension Development Host with live Webview updates. This window can access real files, repositories and connections. |
| Preview UI | `pnpm dev:ui` | Open the Webviews in a browser with simulated data. Try different themes, languages and widths without connecting to servers. |
| Type Check | `pnpm run check` | Run the TypeScript compiler without emitting files. |

Install dependencies once per checkout with `pnpm install --frozen-lockfile`. Keep the terminal open while using either preview. Press Ctrl+C in that terminal to stop its server. To attach a debugger with breakpoints, use **Resources (HMR)** and F5 in VS Code.

## How the project commands are saved

We used Orca's local runtime interface to save these four terminal commands with **Project** scope, then read them back to verify the configuration. Orca stores them locally against the registered repository ID. Worktrees of that project share the entries and run them from their own checkout. Cloning the Git repository on a new machine does not install the commands.

### Configure through the local runtime

The method names below belong to Orca's runtime and can vary by version. Use a local client with permission to update Orca settings. If those methods are unavailable, use the [settings workflow](#configure-through-settings).

1. Run `orca repo show --repo "path:<checkout-root>" --json` with the absolute path of the registered checkout. Use `result.repo.id` as the project ID for every worktree.
2. Call `settings.getTerminalQuickCommands`. In `terminalQuickCommands`, look for entries with `scope.type` equal to `repo` and `scope.repoId` equal to that project ID. Match the labels in the table within that scope.
3. Skip identical entries. For a missing or changed command, call `settings.updateTerminalQuickCommands` with one `upsert` mutation. Reuse the existing command ID when updating. Generate a unique ID for a new command. Leave other projects and global commands untouched.
4. Read the list again. Check each label, command, project ID and `appendEnter` value. Open the dropdown in a second worktree to confirm the same entries are visible. Verifying the configuration does not require launching a preview.

For example, the **Debug (HMR)** update takes this request body. Substitute the two IDs before sending it.

```json
{
  "mutation": {
    "type": "upsert",
    "command": {
      "id": "<command-id>",
      "action": "terminal-command",
      "label": "Debug (HMR)",
      "command": "pnpm dev",
      "appendEnter": true,
      "scope": { "type": "repo", "repoId": "<project-id>" }
    }
  }
}
```

### Configure through Settings

Open **Settings → Quick Commands** in Orca. Choose **Add command…**, select **Project** and the ResourcesExtension repository, then enter the label and command from the table. Repeat for missing entries only. See [Orca's Quick Commands guide](https://orca.dev/docs/terminal#quick-commands) for project scope and where commands run.
