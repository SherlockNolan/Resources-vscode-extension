# Settings reference

[User guide](README.md) · [SSH setup](getting-started.md) · [Git accounts](git.md#accounts-and-access)

Open Settings and search for `@ext:SherlockNolan.resources`. For JSON, run **Preferences: Open User Settings (JSON)**. The tables show the full setting names and defaults.

When you upgrade, Resources moves previously configured settings to the `resources.*` namespace at their original scope. Existing values under the new names take precedence. Update any custom keybindings to use the new command IDs and update the Remote Helper in remote windows.

Resources follows VS Code's display language. Run **Configure Display Language** to switch. The extension includes English and Simplified Chinese. Other display languages use English. File names, commit messages, and command output keep their original text.

## Tab restoration

| Setting | Default | Behavior |
| --- | --- | --- |
| `resources.tabs.restoreOnStartup` | `true` | Keep the Files, Git, Monitor, Resources Manager and Git Accounts tabs that VS Code restores in this window. Turning this off leaves regular editors alone. |
| `resources.tabs.restorePreviewTabs` | `false` | Include temporary Git previews when restoring tabs. Double-click a preview to keep it independently of this option. |
| `resources.tabs.lazyLoadBackgroundTabs` | `true` | Wait for a restored page to become visible before loading its content. VS Code can defer background editors even when this is off. |
| `resources.tabs.restoreNavigationState` | `true` | Return to the previous Git commit, detail tab, file and scroll position when the commit is in the initial history page. |

These options apply to the tabs VS Code reopens. Profile connections, repository discovery and monitoring still follow their own settings.

## Connection and monitoring

| Setting | Default | Behavior |
| --- | --- | --- |
| `resources.sshConfig` | `""` | Empty uses `~/.ssh/config`. To use another file, supply its local path. |
| `resources.interval` | `1` | Seconds between samples when the target is visible in the focused window. Range 1–60. |
| `resources.backgroundInterval` | `5` | Seconds between background samples. Range 1–120. |
| `resources.monitor.historyMinutes` | `5` | Minutes of chart history kept in memory per host. Range 1–120. Reloading VS Code clears the samples. |
| `resources.remote.helperMode` | `"auto"` | [Auto](getting-started.md#how-auto-works) installs the helper in trusted Remote-SSH folders at startup and in trusted WSL or Dev Container windows on demand. Monitor can connect directly over SSH. [Other modes](getting-started.md#choose-a-helper-mode) are `always` (require a helper) and `never` (disable helpers and install prompts). Reconnect direct environments or reload the remote window after changing this setting. |
| `resources.remote.autoMonitor` | `true` | Start sampling the current trusted VS Code remote environment when the helper is ready. Turning this off leaves Auto's installation behavior unchanged. |
| `resources.profiles.autoConnect` | `true` | Connect the linked environments when you explicitly open a profile. Turn this off to connect each environment manually. |
| `resources.profiles.autoMonitor` | `true` | Start sampling available members when you open a profile or connect one of its environments later. This setting alone never connects a remote host. |
| `resources.profiles.onSwitch` | `stopMonitoring` | Controls environments unique to the previous profile. See below. |

- **`stopMonitoring`** keeps connections and stops sampling started by the old profile. Manual monitoring continues.
- **`keep`** keeps connections and collectors. Hidden targets use the background interval.
- **`disconnect`** lists affected Resources sessions and known tasks before disconnecting. Keep the connections, confirm disconnection, or cancel the switch. Shared environments, required container hosts and VS Code's own connection stay available.

Changing the SSH configuration path can disconnect existing sessions. After editing aliases in the current file, run **Resources: Refresh Environments and Files**. Removing an alias from the list can close its session.

## Files

| Setting | Default | Behavior |
| --- | --- | --- |
| `resources.files.integrateInExplorer` | `true` | Show Workspace, Locations, and Transfers in Explorer. Set to `false` for a separate Files icon. |
| `resources.files.autoReveal` | `true` | Follow the active file or folder in the [Files tab's tree](files.md#navigate-with-the-folder-tree) when visible. Otherwise use the sidebar. This never opens an SSH connection. |
| `resources.files.directoryPageSize` | `10000` | Entries per directory batch. Set to `0` for the complete listing. |
| `resources.files.useSystemFolderPicker` | `false` | Show an option to select local folders using the system dialog in Add Folder. |

## Search and transfers

| Setting | Default | Behavior |
| --- | --- | --- |
| `resources.search.overrideNativeShortcuts` | `false` | Bind Ctrl+P to Resources Go to File and Ctrl+Shift+F to Resources Search. |
| `resources.search.everything` | `true` | Use an already running Windows Everything index for eligible file name searches. |
| `resources.search.memoryMB` | `128` | Maximum estimated path cache size per window. |
| `resources.search.diskMB` | `512` | Shared workspace index budget. Zero clears disk indexes and disables persistence. |
| `resources.search.retentionDays` | `30` | Days to keep unused indexes. |
| `resources.search.largeFolderThreshold` | `50000` | Entry count at which to ask about a large folder. |
| `resources.transfers.relayMB` | `100` | Ask before remote-to-remote relay above this total in decimal MB. |
| `resources.transfers.relaySeconds` | `30` | Pause an unconfirmed relay after this many seconds of transfer. |
| `resources.files.backupCount` | `0` | Retained versions per remote file. Zero disables backups. |
| `resources.files.backupCountByServer` | `{}` | Server alias to version count, for example `{"gpu-01": 3}`. |
| `resources.files.logLines` | `5000` | Line limit for a log viewer. |

## Git

| Setting | Default | Behavior |
| --- | --- | --- |
| `resources.git.autoRepositoryDetection` | `true` | Scan configured roots on available hosts. Does not initiate SSH. |
| `resources.git.scanRepositories` | `[]` | Local directories to scan. Use a host override for SSH directories. |
| `resources.git.scanMaxDepth` | `1` | Descend this many levels below each scan root. Range 0–12. |
| `resources.git.ignoredFolders` | `[".git", "node_modules", ".venv"]` | Folder names to skip during discovery. |
| `resources.git.excludedRefs` | `["refs/orca/checkpoints/*"]` | Exclude full Git ref names or prefixes ending in `*` from history and Resources Push. Use `[]` to show all refs. [Examples](git.md#filter-git-refs) |
| `resources.git.autoOpenPreview` | `true` | Open a preview from Source Control while a repository is pinned or another editor is active. An active Git page with an unpinned repository follows in place even when this is off. |
| `resources.git.autoFetch` | `"periodic"` | Fetch on open and periodically. Use `"open"` for open only or `"manual"` to disable automatic fetches. |
| `resources.git.fetchInterval` | `5` | Minutes between periodic fetches. Minimum 1. |
| `resources.git.stallSeconds` | `30` | Seconds without output before Git Activity displays a notice. Minimum 1. The task continues. |
| `resources.git.activityHistoryThreshold` | `100` | Keep this many recently finished activities per window regardless of age. Range 0–350. Use 0 to expire all finished activities by age. |
| `resources.git.activityRetentionMinutes` | `10` | Minutes since completion before entries beyond the threshold expire. Use 0 to trim immediately. Each window holds at most 350 finished entries. |
| `resources.git.authorization` | `"auto"` | Use the target's Git configuration in the current Remote-SSH workspace and prefer local credentials elsewhere. Choose `"server"`, `"local"` or a saved HTTPS account in **Accounts and Access** to override it. |
| `resources.git.hostOverrides` | `{}` | Git settings keyed by SSH alias or `local`. |
| `resources.git.repositoryOverrides` | `{}` | Git settings keyed by host, a colon, and the absolute repository path. |

Automatic fetch requires an open repository with a saved authorization for its remote. A repository override takes priority over a host override, which takes priority over the global value. Inside either override use short names such as `autoFetch`. You can also right-click a repository and choose **Repository Settings**.

## Example configuration

This example keeps a separate Files icon, loads 2,000 entries at a time, and slows background monitoring to one sample every 10 seconds. Git scans a local folder and a remote folder on `lab-gpu` after you connect. Repositories on that host fetch on open, except for the training checkout, which uses manual fetches.

```json
{
  "resources.files.integrateInExplorer": false,
  "resources.files.directoryPageSize": 2000,
  "resources.backgroundInterval": 10,
  "resources.git.scanRepositories": ["D:/Projects"],
  "resources.git.hostOverrides": {
    "lab-gpu": {
      "scanRepositories": ["~/projects"],
      "autoFetch": "open"
    }
  },
  "resources.git.repositoryOverrides": {
    "lab-gpu:/home/demo/projects/training": {
      "autoFetch": "manual"
    }
  }
}
```

Replace the example aliases and directories with your own. On Linux, use a local path such as `/home/demo/projects`. Keep credentials out of this file. Use [Accounts and Access](git.md#accounts-and-access) to manage them.
