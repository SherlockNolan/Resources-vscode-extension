# Files and transfers

[User guide](README.md) · [SSH setup](getting-started.md#connect-a-linux-server) · [Files settings](settings.md#files)

The **Resources Workspace** tree in Explorer keeps project folders from different machines together. A Files tab gives you a full listing, path completion, search, and transfer controls for one of those folders.

![Explorer shows two servers in the Training profile. The Files tab lists the contents of lab-gpu's training folder.](images/files-explorer.png)

In this example, selecting `train.py` in Explorer opens it on `lab-gpu`. To browse both machines side by side, right-click `training` and `results` in turn and choose **Open in Resources Files**. Drag one tab to a second editor group. Each tab has its own path and navigation history.

Files and Git tabs share the **Tabs › Remote Label** setting (`resources.tabs.remoteLabel`). Local tabs show the name alone. Remote tabs carry an SSH badge. With the default `smart` mode, opening `training` on two servers shows `training [lab-gpu]` and `training [lab-cpu]`. Closing one removes the suffix from the other. A local tab with the same name also triggers the remote suffix. Choose `always` to keep server names visible or `iconOnly` to hide them. Hover over the location selector in Files or the repository button in Git to see the host and full path.

Right-click a folder in either Resources tree to create files, launch a shell with **Open in Integrated Terminal**, or search with **Find in Folder...**. Folders inside the VS Code workspace open in Search. Other folders open in a Files tab with content search selected. On Windows, **Reveal in File Explorer** opens the local folder's location.

### Create and rename in the sidebar

Right-click a folder in **Resources Workspace** or **Resources Locations** and choose **New File...** or **New Folder...**. You can also use the two creation buttons above the workspace tree. If you select a file first, the new item goes into its parent folder.

- Type `src/lib/index.ts` to create missing folders and open the new file. End a new file name with `/` to create a folder instead.
- On a folder added to Resources Workspace, `F2` renames the actual directory and updates saved paths across profiles. To change only its label in this profile, right-click and choose **Rename Display Name**. **Reset Display Name** restores the folder name. Both label actions work offline.
- Press `F2` to rename a file or folder. The first selection leaves the extension intact. Press `F2` again to cycle through the full name, extension and base name.
- Press `Enter` to confirm or `Esc` to cancel. Clicking another row accepts a valid name. A name conflict stays in the tree so you can correct it without overwriting anything.

**Copy Relative Path** uses the project root you expanded. Selecting the root itself copies `.`. For multiple items, each path goes on its own line. **Remove from Resources Workspace** removes the shortcut and leaves the folder on disk.

## Workspace profiles

An open Remote-SSH, WSL or Dev Container folder also appears as a temporary root. Opening and revealing files uses the original VS Code remote path. Changing windows leaves saved profiles intact. Use **Add Current Folder to Resources Workspace** to keep the folder in a profile.

The three Resources views appear in Explorer by default.

| View | What it holds |
| --- | --- |
| **Resources Locations** | Local drives, SSH aliases, favorites, and recent folders |
| **Resources Workspace** | Folder shortcuts for the active Resources profile |
| **Resources Transfers** | Queued, running, completed, canceled, and failed transfers |

A profile can group folders from several machines without changing your VS Code `.code-workspace` file.

1. Run **Resources: New Workspace Profile…** and give the profile a name such as `Training`.
2. Click **Add Folder to Resources Workspace** in the view header. Type a server name, a recent folder, a path such as `F:\Projects`, or `resources://` to browse by environment. The picker lists known environments without connecting. Choose **Connect** to browse an offline host.
   - Try `resources://local/D:/Code/`, `resources://ssh/lab-gpu/data/`, or `resources://wsl/Ubuntu/home/`. Use `resources://docker/` to choose a running container. These [picker addresses](design.md#from-a-picker-address-to-a-file) use forward slashes. Profiles store the original host and path.
   - Press `Tab` to complete a path or `Enter` to browse a folder. Choose `..` to go up. The eye button toggles dot folders. **Load More** continues a long listing.
   - Use `↑` or `↓` to focus a folder, then `Space` to toggle its checkbox. While typing a path, spaces remain part of its name. Use **Select Current Folder** to include the directory you are browsing.
   - Clear the field or choose **Folder Locations** to switch environments. For example, check `project` on two servers and a local drive. The title shows the total. Choose **OK** or press `Ctrl+Enter` (`Cmd+Enter` on macOS) once to add all three to the profile. `Esc` discards the selection.
   - Use a folder’s context menu to add it directly, or choose **Add Current Folder to Resources Workspace** in a Files tab.
3. Run **Resources: Group and Sort Workspace Folders…** to group roots by host or show a flat list. Drag one project root onto another to reorder the shortcuts. Removing a project from the profile keeps the folder on disk.
4. Use **Resources: Switch Workspace Profile…** to change sets. Resources saves your folders and the Git repositories you open in each profile. After restarting VS Code, choose a profile from **Resources Workspace** or **Resources Repositories**. The picker lists the last selection first. The last profile stays inactive until you open it. Opening a profile connects all linked environments by default.

### Manage profiles

From **Switch Workspace Profile…**, choose **Manage Workspace Profiles…**. You can also run **Resources: Manage Workspace Profiles…** from the Command Palette. Selecting a name in the editor lets you review or edit that profile without activating it. Choose **Switch to Profile** to use it.

The profile editor has three tabs. **Resources** shows environments, folders and saved Git repositories. **Shortcuts** collects port forwards, command snippets and saved searches. **Preferences** controls folder order, server grouping and Git discovery. Use the arrow keys to move between tabs.

In a narrow editor, use the top dropdown to preview profiles or browse **All Environments**. On wide screens, hover or focus an environment to show quick actions. The **…** menu on the row always lists the available actions.

Use **All Environments** to browse local and SSH hosts, saved targets and the current VS Code remote window. In a trusted window the manager also lists installed WSL distributions on Windows and containers on the active local Docker engine. Discovery does not start a distribution, a container or a remote Docker connection. Stopped containers are marked. Start them externally, then refresh the group. Connecting, favoriting or adding a discovered environment to a profile saves it.

Hover over a group heading or focus it with the keyboard to reveal its actions. The SSH gear opens the Remote-SSH configuration picker when installed. Without it, Resources offers user and system configuration files, settings and help. The **+** button adds a host. Drag the divider or use its arrow keys to resize the sidebar. Double-click or press Enter to restore its default width. **Git Accounts** and **Settings** are at the bottom of the sidebar.

Select a name to see known folders, repositories and port forwards. **Scan Folder…** looks for repositories under a directory you choose on an available environment.

Collapse groups by clicking their headings. Filtering expands matching groups temporarily. Press **Esc** to clear the filter and restore your previous layout. To find a new WSL distribution or running container, expand **WSL** or **Docker / Dev Containers** and use the add action in that group.

To save an environment, choose **… → Add to Workspace Profile…**. For a folder, repository or port forward, choose **+** in its row. Pick a destination profile when prompted. This keeps the current profile active. The manager follows the VS Code Modern UI and layout density settings independently of your color theme.

- Each folder and saved repository links its environment automatically. Choose **… → Keep in profile independently** on an automatic link to keep that environment even if you later remove its last folder or repository.
- Adding a saved port forward links its host. Selecting a rule opens the tunnels panel. A saved search reopens its filters for review. A command snippet offers **Run** in the current profile. Opening the profile leaves all three idle.
- Click **Folders** or **Saved Git Repositories** to collapse or expand each list. Each profile remembers its layout. Counts and **Add** stay visible.
- Use **+** next to **Workspace Profiles** to start empty or choose **… → Duplicate Profile** beside the profile title to copy its folders, saved repositories and preferences. Edits are saved automatically. The last remaining profile cannot be deleted.
- Use **Add** in **Folders** for local and SSH folders. In **Saved Git Repositories**, select recent repositories or browse to folders containing a `.git` directory or file. A saved offline path does not connect its server.
- Drag a row or focus it and press `Alt+Up/Down` to reorder. Moving a folder switches project sorting to manual. With grouping on, reorder folders within each server.
- Removing an entry only changes the profile. Auto discovery can still find repositories inside the profile’s folders. Turn off **Auto Discover Repositories** to skip that scan for this profile. The Git settings still apply when discovery is enabled.

**Resource Scope** filters lists by **Current Workspace**, **All Environments**, **Connected Only**, or **Favorites**. Change it in Resources Locations, the Files location menu, Monitor, Resources Repositories, the terminal picker, Search, or SSH Tunnels. Each area remembers its choice for this window. Search and Go to File share a choice and start with the combined VS Code and Resources workspace folders. A Files tab searches only the directory it displays.

**Favorites** are shared across profiles. **Recent** keeps up to 30 folders. Switching hosts in the browser tries the last folder for that host, then falls back to its home directory.

For the example above, add `~/training` from `lab-gpu` and `~/results` from `lab-cpu`. Choose grouping by host to give each server its own heading. Add a local reports folder to the same profile to see all three destinations under **Quick Access**.

## Navigate with the folder tree

Use **Toggle File Navigation**, the first button on the Files toolbar, to show or hide the left pane. Drag its right edge to change its width or drag the divider between **Quick Access** and **Folders** to change their heights. Drag the intersection to adjust both at once. Double-click a divider to reset it. Each Files tab remembers the layout.

![Quick Access lists training on lab-gpu, results on lab-cpu, and a local reports folder. Folders follows the training directory.](images/file-browser.png)

- **Quick Access** lists home folders and local drives. Expand **Workspace**, **Favorites**, or **Recent** to see the folders in that group. Collapse Quick Access to hide all three groups without changing the **Folders** tree.
- **Folders** shows the local machine and connected SSH hosts. Click an arrow to expand a folder or click its name to open it in the current tab. **Locate Current Folder** brings the current directory back into view.

By default, the tree follows the current folder. When you edit a file beside a Files tab, the tree locates the file's parent and the listing on the right stays where you left it. Once all Files tabs are hidden or closed, the Resources sidebar follows the active editor, preferring the deepest matching project root.

Toggle **Follow Active Editor and Files Tab** on the sidebar toolbar to pause this behavior. Run **Resources: Reveal in Resources Sidebar** to locate a file once. The sidebar uses VS Code's `files.exclude` setting. Dotfiles such as `.gitignore` are visible by default, while excluded paths reveal their nearest visible parent. Use **Toggle Hidden File Visibility** to include excluded entries.

## Navigate by path

Click a breadcrumb to jump to an ancestor. Click empty space in the address bar, select the pencil, or press `Ctrl+L` to type. Enter a local path such as `D:\Projects`, a remote absolute path, a relative path such as `../runs`, or `~` for the current machine's home directory.

![Typing co in the path bar offers the configs folder and config.yaml](images/path-completion.png)

In `~/training`, press `Ctrl+L` and type `/home/demo/training/co`. With **configs/** highlighted, `Tab` inserts the directory and offers its children. To open the configuration file instead, select **config.yaml** and press `Enter`.

Use `↑` and `↓` to choose a suggestion. Press `Tab` to complete it and continue into a directory. Press `Enter` to open the folder or file, or `Esc` to cancel. Type a leading dot to suggest hidden names. The list shows up to 120 matches.

Use the location selector to switch hosts or open a local drive, including when the navigation pane is hidden. Selecting a disconnected alias requests a connection to that server. Press `F5` to refresh the current folder and detect drives that have been added or removed. On Windows, a network share such as `\\nas\share\` appears as a single breadcrumb root.

## Large directories

Drag across rows in Details view or tiles in Icon view to select multiple items. Hold `Ctrl` to toggle items or `Shift` to add them. Drag near the top or bottom of the list to scroll. Press `Esc` before releasing the mouse to restore the previous selection.

By default, Files reads **10,000 entries per batch**. The tree and browser share the listing for a directory. Choose **Load more** to continue, **Cancel loading** to stop the current read, or **Retry loading** after an error.

Sorting, suggestions, and `Ctrl+A` apply to loaded entries. To find a file beyond the current batch, use search or enter its full path. Set [`resources.files.directoryPageSize`](settings.md#files) to `0` to read the entire directory in one go.

## Search by name or content

Press `Ctrl+F`. The default search matches file and folder names. Toggle **Search by Content** to search lines inside files. Enter a query and press `Enter`. Changing an option reruns the active search. Press `Esc` in the search box to return to the folder.

| Option | Shortcut | Example |
| --- | --- | --- |
| Match case | `Alt+C` | Distinguish `README` from `readme` |
| Match whole word | `Alt+W` | Find `port` without matching `report` |
| Regular expression | `Alt+R` | Match names such as `train12.py` with `^train[0-9]+\.py$` |

The filter button narrows the names already loaded. It sends no directory request. Press Enter to search the current folder and its descendants. A Files tab returns up to 300 hits. Select a match to open its line or use **Show in Files** from the full search results to open its folder.

| Entry point | Scope and operation |
| --- | --- |
| **Resources: Show Search Sidebar** | Choose **Contents** for text or **Files** for names. Expand **Search In** to select environments and folders. Choose **Open Search in Editor** to carry over the query and selections. |
| **Resources: Search in Current Folder** | Search file names under the selected folder in Files. |
| **Resources: Go to File** | Type part of a name or path. Recent files appear first, then indexed paths. Select a result to open it. |
| **Resources: Open Search in Editor** | Use the same modes and filters with a larger results area. Toggle the read-only preview to inspect matching lines. Each root returns up to 2,500 hits. |
| **Advanced Search Here** | Open the full search UI with only the current directory checked. |

**Current Workspace** combines VS Code folders and the current Resources profile. Check an environment to include its folders or check folders individually. Collapsing a group keeps the selection. Offline hosts stay disconnected.

Choose **Custom Folders** to start with the currently checked folders. Hover over **Search In** or move keyboard focus there. Use **+** beside the dropdown to [pick folders across environments](design.md#from-a-picker-address-to-a-file). The **×** on a folder removes it from this list only. Both scopes remember their checks separately for each profile in the current VS Code workspace. Even an empty selection is remembered. Go to File keeps its own scope.

Open **…** below the query to include or exclude patterns such as `src/**` and `**/dist/**`. The include field can restrict results to changed files or open editors. **More Filters** adds extensions, sizes in KB and modification dates. Press Enter to search. Select a match to open it, copy its file with Ctrl+C or cut it with Ctrl+X. The native shortcuts remain unchanged until you enable [shortcut overrides](settings.md#search-and-transfers).

In a trusted workspace, expand the arrow beside **Contents** search to enter replacement text. **Replace All** applies only to returned lines, including when the search reached a limit. Review the sample and affected files before confirming. If a line changed or its excerpt was truncated, run a narrower search or edit the file directly. The edits open in VS Code for review, saving or undo.

In a trusted remote window, [Auto](getting-started.md#how-auto-works) lets you search before the Remote Helper is ready, even if [setup fails](troubleshooting.md#remote-helper-setup). Resources uses VS Code to list names and read text files up to **8 MiB each** for local matching. Narrow the folder or file pattern to reduce data transfer. Background indexing for that host waits for the helper.

On Windows, unfiltered name searches can use a running Everything instance. Resources also enumerates paths to cover unindexed folders. Text search normally runs on the file host with ripgrep when available. Linux can use grep and Windows SSH can use PowerShell. Regex syntax can vary across engines. The index records paths, never file contents. Workspace indexes live on this computer. Temporary folders use memory only. **Manage Search Cache…** shows usage by host and folder.

Background indexing skips large folders. An explicit search asks whether to continue, skip once or exclude the folder from the current profile. Partial results remain visible. Reset exclusions in **Manage Search Cache…**, then run the query again.

## Compare, recover and follow logs

- Use **Compare with Local File…** on a remote file to open a VS Code diff. If a connection drops, keep the dirty tab open. On reconnect, review conflicting changes before choosing a new save base. Only a subsequent save writes the file.
- Remote backups are off by default. Set `resources.files.backupCount` or its per-server override to enable them. Overwriting through Resources keeps versions under a sibling `.resources-backups` directory on that server. Consider excluding that directory from Git. Choose **Compare and Restore Backups…** to inspect a version, then confirm the restore. Terminal commands and saves by other providers are outside this mechanism.
- **Follow Log** starts with the last 256 KiB. Pause, resume, clear or return to the bottom. The viewer limits retained text to the configured number of lines and two million characters. Closing the tab or disconnecting stops polling.

## Edit a remote file

Double-click a file to open it in VS Code. Files on the current VS Code remote workspace host keep their `vscode-remote:` URI. Files on other Resources connections use the `resources-ssh:` file system. Saving writes to the selected host.

For files managed by Resources, keep these limits in mind.

- Resources checks for external changes before replacing a file. If a save conflicts, preserve your edits in a separate buffer, reopen the remote version, and reconcile the changes.
- A save uses a temporary file in the same directory. Over SFTP, replacing an existing file requires write access to that directory and OpenSSH's atomic rename extension on the server. Basic permission bits are retained. ACLs, hard links, and extended attributes may change.
- For remote files larger than 32 MiB, choose **Preview Last 256 KiB** or **Download to Local**. The separate **Preview** pane shows text or supported images without opening an editor.
- Use **Properties and Permissions → Change Permissions** on a remote file or folder to enter a three-digit octal mode. This action uses your SSH account's permissions.

## Transfer files

To send a finished run to the analysis machine, select `metrics.json` in the `lab-gpu` tab and press `Ctrl+C`. Focus the `results` listing on `lab-cpu` and press `Ctrl+V`. Check the destination host in the location selector before pasting.

| Task | Steps |
| --- | --- |
| Upload from your computer | In the remote folder, choose **Upload → Upload Files** or **Upload Folders**. |
| Paste from Windows File Explorer | Copy files in Windows, focus the destination listing in Resources, and press `Ctrl+V`. |
| Download | Select the remote items, choose **Download to Local**, and select a destination folder. |
| Copy between servers | Connect both hosts. Select files in one tab, press `Ctrl+C`, focus the other tab, and press `Ctrl+V`. |
| Move between folders | Use `Ctrl+X` and `Ctrl+V`. Check the transfer result before closing either session. |

Copying and moving within the same server use that server's filesystem. A failed host-side operation stops without relaying data. Cross-server transfers stream through your computer. Resources asks for confirmation before relaying a batch larger than 100 MB or with an unknown size. If a smaller relay takes 30 seconds, it pauses and asks once. These thresholds are adjustable. A cross-host move verifies SHA-256 checksums before removing source files. Recursive copies reject symbolic links and special files.

Windows File Explorer can paste local file lists and request remote file contents on demand. Keep the source window and connection open. The Windows shell receives a copy. Use Ctrl+X and Ctrl+V inside Resources to move files. A new clipboard selection invalidates the previous one. For unsupported names or very large selections, use **Download to Local**. Transfer tasks can be grouped by host or type, including active searches and indexing jobs.

Open **Resources Transfers** or the browser's **Transfers** button to inspect progress. Check the destination before retrying a failed or canceled transfer. If a name is already taken, **Keep Both** creates a numbered copy.

**Deletion is permanent on a remote host.** Resources asks VS Code to use the trash for local deletions. Review the machine and path in the confirmation dialog.

## Browser shortcuts

These shortcuts apply while the file list has focus.

| Keys | Action |
| --- | --- |
| `Alt+←`, `Alt+→`, `Alt+↑` | Back, forward, parent directory |
| `Ctrl+L`, `Ctrl+F` | Edit the path or focus search |
| `Enter`, `Ctrl+Enter` | Open the selection or open a folder in a new tab |
| `Ctrl+click`, `Shift+click`, `Ctrl+A` | Toggle an item, select a range, select loaded items |
| `Ctrl+C`, `Ctrl+X`, `Ctrl+V` | Copy, cut, paste |
| `Ctrl+Shift+N`, `F2`, `Delete` | Create a folder, rename, delete |
| `F5`, `Esc` | Refresh or clear the selection |
