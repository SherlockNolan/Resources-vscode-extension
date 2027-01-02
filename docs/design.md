# How Resources works

[User guide](README.md) · [Settings](settings.md) · [UI guidelines](ui-guidelines.md) · [Development](development.md)

**Resources everywhere. Managed in one place.**

**资源无处不在，管理尽在一处。**

You can edit a training script on `lab-gpu`, compare its Git history and copy results to `lab-cpu` in one VS Code window. Both machines may have a folder called `/srv/training`. When you open the one on `lab-gpu`, saving the script, opening a terminal there and checking the Git status all target `lab-gpu`. Changing the folder's display name leaves that destination intact.

## Six areas of the workbench

| Area | What you choose | What follows that choice |
| --- | --- | --- |
| [Resources Manager](files.md#manage-profiles) | Environments and a workspace profile | The set of folders, repositories and shortcuts for a task |
| [Files and Explorer](files.md) | A folder or file in one environment | The editor, directory listing, clipboard operations and transfer destination |
| [Search and Go to File](files.md#search-by-name-or-content) | A query and the roots to include | File paths or matching lines, grouped by environment and folder |
| [Git and Source Control](git.md) | A working tree, branch or revision | Changes, history, comparisons, account choices and Git Activity |
| [Monitor](monitor.md) | An available environment | CPU, memory, disks, network, processes and supported GPUs |
| [Terminals, tunnels and server tools](ssh-tools.md) | A working directory, forwarding rule or explicit set of hosts | The shell, forwarded address, service, scheduled task or batch command |

Available actions depend on the target and its capabilities. Check [connection options](getting-started.md) before assuming that an environment with file access also supports a collector or a shell.

## Environments and profiles

An **environment** identifies where work runs. **All Environments** lists the local computer, SSH hosts, WSL distributions and Docker or Dev Container targets. Resources can also use the current VS Code remote window. Discovery lists known targets without walking every filesystem, starting stopped containers or logging in to each host.

A **folder** is a location in an environment. A **repository** adds Git state for a working tree at a location. A folder can contain several repositories. Linked worktrees have separate paths and checkouts even when they share Git history.

A **Resources Workspace Profile** collects references across environments. For example, `Training` can contain a local reports folder, the checkout on `lab-gpu`, the results folder on `lab-cpu` and a Jupyter forwarding rule. Adding a folder, a saved repository or a tunnel rule links its environment. Keep an environment independently if it should remain after its last reference is removed.

- Adding or removing a profile entry leaves the VS Code workspace and the underlying files intact. The same directory can have different display names in two profiles.
- **Resource Scope** filters what a view shows. The four choices are **Current Workspace**, **All Environments**, **Connected Only** and **Favorites**. Files, Monitor, Git, Go to File, the terminal picker and SSH Tunnels each keep their choice in the window. Search uses a separate folder selection. Filtering leaves membership and connections unchanged.
- **Connection** makes a target available. **Monitoring** collects samples on an available target. Stopping collection leaves file access and running terminals available.

### What happens when a profile changes

| Action | Expected behavior |
| --- | --- |
| Inspect a profile, restore a tab or filter a list | Leave the current profile and connections unchanged. Restored tabs can wait for a connection. |
| Explicitly open a profile | In a trusted window, connect linked environments by default. Start monitoring eligible members as they become available. Saved searches, snippets and forwarding rules wait for an explicit action. |
| Turn off automatic connection but keep automatic monitoring | Wait for the user to connect each unavailable member, then start sampling it. |
| Switch away | By default, keep connections and stop only the sampling the old profile started on environments unique to it. Preserve manual monitoring. |
| Choose the disconnect policy | Show affected sessions and known tasks. Allow keeping connections, disconnecting or cancelling the switch. Protect shared targets, required container hosts and the VS Code connection. |

After a restart, Resources remembers the last profile for the picker. Opening it is a separate step. See [connection and monitoring settings](settings.md#connection-and-monitoring) for the independent profile and Remote Helper controls.

## From a picker address to a file

The **Add Folder to Resources Workspace** and **Add Folders to Search…** actions share a picker that accepts `resources://` with forward slashes. Use it to browse across environments. In a Files tab, the [address bar](files.md#navigate-by-path) already has an environment and takes paths for that environment.

| Picker input | Meaning |
| --- | --- |
| `resources://` | Browse environment types |
| `resources://local/D:/Code/` | The local Windows folder `D:\Code` |
| `resources://ssh/lab-gpu/srv/training/` | Folder `/srv/training` on SSH alias `lab-gpu` |
| `resources://wsl/Ubuntu/home/demo/` | Folder `/home/demo` in the Ubuntu distribution |
| `resources://docker/` | Choose a container and let the picker supply its environment key |

For the SSH example, three representations serve different purposes.

1. **Navigation.** The picker resolves the environment key and decodes each path segment. Use the picker formatter for literal characters such as `#`, `%` and `?`. An unknown target must never silently resolve to a local path.
2. **Identity.** The profile saves a location such as `{ host: "lab-gpu", path: "/srv/training" }`. The local host key is the empty string. Keep the environment key and absolute path together when matching a result, restoring a view or choosing a transfer route. A display label alone can be ambiguous.
3. **Editor access.** VS Code opens local files with `file:`. For a matching remote workspace, reuse its `vscode-remote:` URI and authority. Other Resources connections use the `resources-ssh:` file system provider, including direct WSL and container connections. The provider derives its authority from the host key. Use its conversion functions to open files and resolve editor selections.

The picker address is valid inside Resources. Use **Copy Path** for a shell on the selected machine. **Copy Relative Path** uses the project root you expanded, even when a file belongs to several roots. A `resources-git-tab:` URI identifies a Git editor tab and cannot be used as a file path.

## Keep the workbench predictable

Use VS Code's display language, theme and keyboard conventions throughout. For example, a Light Modern color theme can use the classic layout. Match the workbench layout setting separately. The [UI guidelines](ui-guidelines.md#human-factors) explain how to keep the target clear, preserve focus and recover from errors.

### Files and search

Use the [Explorer interaction model](files.md#create-and-rename-in-the-sidebar) for file selection, inline creation, rename, clipboard actions and native editor previews. On a saved root, **Rename** changes the real directory across profiles. **Rename Display Name** changes only this profile's label. **Remove from Resources Workspace** removes the reference.

With automatic reveal enabled, the visible Files tree follows the active editor without navigating the right-hand listing. Once all Files tabs are hidden, the sidebar takes over. Prefer the deepest matching root and preserve keyboard focus.

Search in a Files tab stays under its current directory. The Search sidebar and full page start in **Contents** and also support **Files**. **Current Workspace** combines VS Code workspace folders with the current Resources profile roots. **Custom Folders** keeps a separate list for each profile in the current VS Code workspace. Both views share the selection. Go to File matches names and paths and retains its own scope. Native search shortcuts stay in place by default.

The [path index](files.md#search-by-name-or-content) stores names and paths. Workspace indexes can persist locally within the [cache budget](settings.md#search-and-transfers). Other directories use memory only. Background indexing skips oversized directories. An explicit search lets you continue, skip once or exclude the directory from the current profile.

### Git and editor tabs

Use Source Control for working changes and commit drafts. Use the full Git page for history, comparisons and the file tree at a revision. Selecting a historical commit leaves the checkout alone. A Git terminal opens in the selected working tree.

| User action | Result |
| --- | --- |
| Select another repository with a following Git page active | Switch that page in place, even when automatic previews are disabled. |
| Select a repository while editing a file or viewing a pinned repository | Leave the current document or pinned page intact. Use the current group's preview slot when both automatic preview and VS Code editor preview are enabled. |
| Double-click a preview tab | Keep the editor open. It can still follow repository selections. |
| Pin the repository | Keep the page open and lock it to the current repository. |
| Unpin | Stay on the same repository, commit and scroll position. Follow the next selection without converting the tab into a preview. |

See [Git tabs](git.md#open-a-repository) and [tab restoration](settings.md#tab-restoration) for startup behavior.

### Where data and commands go

- Run Git and content searches where the files live. For a same-environment copy or move, use that environment's filesystem. If it fails, report the failure and stop. Never fall back to a local relay.
- For a [cross-server transfer](files.md#transfer-files), identify both endpoints and the local relay. Confirm large or unknown batches before transfer and pause for confirmation on a slow relay. Verify a cross-host move before removing the source.
- Keep environment login, commit author identity, Git read access and push access separate. Show the working tree, destination branch and remote before sensitive actions. Follow the [account and authorization rules](git.md#accounts-and-access) for the selected target.
