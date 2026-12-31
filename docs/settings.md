# Settings reference

[User guide](README.md) · [SSH setup](getting-started.md) · [Git accounts](git.md#accounts-and-access)

Open Settings and search for `@ext:SherlockNolan.resources`. For JSON, run **Preferences: Open User Settings (JSON)**. The tables show the full setting names and defaults.

Resources follows VS Code's display language. Run **Configure Display Language** to switch. The extension includes English and Simplified Chinese. Other display languages use English. File names, commit messages, and command output keep their original text.

## Connection and monitoring

| Setting | Default | Behavior |
| --- | --- | --- |
| `personalResources.sshConfig` | `""` | Empty uses `~/.ssh/config`. To use another file, supply its local path. |
| `personalResources.interval` | `1` | Seconds between samples when the target is visible in the focused window. Range 1–60. |
| `personalResources.backgroundInterval` | `5` | Seconds between background samples. Range 1–120. |
| `personalResources.monitor.historyMinutes` | `5` | Minutes of chart history kept in memory per host. Range 1–120. Reloading VS Code clears the samples. |
| `personalResources.remote.helperMode` | `"auto"` | [Remote Helper mode](getting-started.md#choose-a-helper-mode) for all trusted connections. `auto` prefers a helper, `always` requires one and `never` disables helpers and install prompts. Reconnect direct environments or reload the remote VS Code window after changing this setting. |
| `personalResources.remote.autoMonitor` | `true` | Start sampling the current trusted VS Code remote environment through the installed helper. |
| `personalResources.profiles.autoConnect` | `true` | Connect the linked environments when you explicitly open a profile. Turn this off to connect each environment manually. |
| `personalResources.profiles.autoMonitor` | `true` | Start sampling available members when you open a profile or connect one of its environments later. This setting alone never connects a remote host. |
| `personalResources.profiles.onSwitch` | `stopMonitoring` | Controls environments unique to the previous profile. See below. |

- **`stopMonitoring`** keeps connections and stops sampling started by the old profile. Manual monitoring continues.
- **`keep`** keeps connections and collectors. Hidden targets use the background interval.
- **`disconnect`** lists affected Resources sessions and known tasks before disconnecting. Keep the connections, confirm disconnection, or cancel the switch. Shared environments, required container hosts and VS Code's own connection stay available.

Changing the SSH configuration path can disconnect existing sessions. After editing aliases in the current file, run **Resources: Refresh**. Removing an alias from the list can close its session.

## Files

| Setting | Default | Behavior |
| --- | --- | --- |
| `personalResources.files.integrateInExplorer` | `true` | Show Workspace, Locations, and Transfers in Explorer. Set to `false` for a separate Files icon. |
| `personalResources.files.autoReveal` | `true` | Follow the active file or folder in the [Files tab's tree](files.md#navigate-with-the-folder-tree) when visible. Otherwise use the sidebar. This never opens an SSH connection. |
| `personalResources.files.directoryPageSize` | `10000` | Entries per directory batch. Set to `0` for the complete listing. |
| `personalResources.files.useSystemFolderPicker` | `false` | Show an option to select local folders using the system dialog in Add Folder. |

## Search and transfers

| Setting | Default | Behavior |
| --- | --- | --- |
| `personalResources.search.overrideNativeShortcuts` | `false` | Bind Ctrl+P to Resources Go to File and Ctrl+Shift+F to Resources Search. |
| `personalResources.search.everything` | `true` | Use an already running Windows Everything index for eligible file name searches. |
| `personalResources.search.memoryMB` | `128` | Maximum estimated path cache size per window. |
| `personalResources.search.diskMB` | `512` | Shared workspace index budget. Zero clears disk indexes and disables persistence. |
| `personalResources.search.retentionDays` | `30` | Days to keep unused indexes. |
| `personalResources.search.largeFolderThreshold` | `50000` | Entry count at which to ask about a large folder. |
| `personalResources.transfers.relayMB` | `100` | Ask before remote-to-remote relay above this total in decimal MB. |
| `personalResources.transfers.relaySeconds` | `30` | Pause an unconfirmed relay after this many seconds of transfer. |
| `personalResources.files.backupCount` | `0` | Retained versions per remote file. Zero disables backups. |
| `personalResources.files.backupCountByServer` | `{}` | Server alias to version count, for example `{"gpu-01": 3}`. |
| `personalResources.files.logLines` | `5000` | Line limit for a log viewer. |

## Git

| Setting | Default | Behavior |
| --- | --- | --- |
| `personalResources.git.autoRepositoryDetection` | `true` | Scan configured roots on available hosts. Does not initiate SSH. |
| `personalResources.git.scanRepositories` | `[]` | Local directories to scan. Use a host override for SSH directories. |
| `personalResources.git.scanMaxDepth` | `1` | Descend this many levels below each scan root. Range 0–12. |
| `personalResources.git.ignoredFolders` | `[".git", "node_modules", ".venv"]` | Folder names to skip during discovery. |
| `personalResources.git.autoOpenPreview` | `true` | Open a preview from Source Control while a repository is pinned or another editor is active. An active Git page with an unpinned repository follows in place even when this is off. |
| `personalResources.git.autoFetch` | `"periodic"` | Fetch on open and periodically. Use `"open"` for open only or `"manual"` to disable automatic fetches. |
| `personalResources.git.fetchInterval` | `5` | Minutes between periodic fetches. Minimum 1. |
| `personalResources.git.stallSeconds` | `30` | Seconds without output before Git Activity displays a notice. Minimum 1. The task continues. |
| `personalResources.git.activityHistoryThreshold` | `100` | Keep this many recently finished activities per window regardless of age. Range 0–350. Use 0 to expire all finished activities by age. |
| `personalResources.git.activityRetentionMinutes` | `10` | Minutes since completion before entries beyond the threshold expire. Use 0 to trim immediately. Each window holds at most 350 finished entries. |
| `personalResources.git.authorization` | `"auto"` | Use the target's Git configuration in the current Remote-SSH workspace and prefer local credentials elsewhere. Choose `"server"`, `"local"` or a saved HTTPS account in **Accounts and Access** to override it. |
| `personalResources.git.hostOverrides` | `{}` | Git settings keyed by SSH alias or `local`. |
| `personalResources.git.repositoryOverrides` | `{}` | Git settings keyed by host, a colon, and the absolute repository path. |

Automatic fetch requires an open repository with a saved authorization for its remote. A repository override takes priority over a host override, which takes priority over the global value. Inside either override use short names such as `autoFetch`. You can also right-click a repository and choose **Repository Settings**.

## Example configuration

This example keeps a separate Files icon, loads 2,000 entries at a time, and slows background monitoring to one sample every 10 seconds. Git scans a local folder and a remote folder on `lab-gpu` after you connect. Repositories on that host fetch on open, except for the training checkout, which uses manual fetches.

```json
{
  "personalResources.files.integrateInExplorer": false,
  "personalResources.files.directoryPageSize": 2000,
  "personalResources.backgroundInterval": 10,
  "personalResources.git.scanRepositories": ["D:/Projects"],
  "personalResources.git.hostOverrides": {
    "lab-gpu": {
      "scanRepositories": ["~/projects"],
      "autoFetch": "open"
    }
  },
  "personalResources.git.repositoryOverrides": {
    "lab-gpu:/home/demo/projects/training": {
      "autoFetch": "manual"
    }
  }
}
```

Replace the example aliases and directories with your own. On Linux, use a local path such as `/home/demo/projects`. Keep credentials out of this file. Use [Accounts and Access](git.md#accounts-and-access) to manage them.
