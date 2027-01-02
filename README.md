<div align="center">

<img src="resources/icon.png" width="60" height="60" align="absmiddle" alt="">

<h1 align="center">
    Resources - Extension for VS Code
</h1>

**资源无处不在，管理尽在一处。**

**Resources everywhere. Managed in one place.**

[![Project version](https://img.shields.io/badge/version-v0.28.0-2f80ed)](CHANGELOG.md#0280)
[![Install Resources from Visual Studio Marketplace](https://img.shields.io/badge/VS%20Marketplace-Install-0078D4)](https://marketplace.visualstudio.com/items?itemName=SherlockNolan.resources)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%2F%20Linux-0078D4)](#platform-support)
[![Resources Noncommercial License](https://img.shields.io/badge/license-Resources%20Noncommercial-A42E2B)](LICENSE)

[GitHub](https://github.com/SherlockNolan/Resources-vscode-extension) · [Report an issue](https://github.com/SherlockNolan/Resources-vscode-extension/issues) · [Releases](https://github.com/SherlockNolan/Resources-vscode-extension/releases) · [Getting started](docs/getting-started.md) · [User guide](docs/README.md) · [Settings](docs/settings.md) · [Troubleshooting](docs/troubleshooting.md)

<div align="center">
<img src="docs/images/overview.png" width="75%" alt="Resources everywhere. Managed in one place. A local Git repository alongside files and GPU activity on lab-gpu." title="资源无处不在，管理尽在一处。">
</div>

</div>

Review a local Git commit, edit `train.py` on `lab-gpu`, check which GPUs are free, and forward a notebook port from `lab-cpu` without switching windows. Resources uses your system OpenSSH configuration. **You choose which servers to connect to.**

## Quick start

1. In **VS Code desktop 1.100+**, install [Resources from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=SherlockNolan.resources) or run `code --install-extension SherlockNolan.resources`. For offline installation, use the [VSIX instructions](docs/getting-started.md#install-and-try-a-local-folder).
2. Open **Explorer → Resources Locations**. Try **Local**, or select a Linux host under **SSH Servers** from your `~/.ssh/config`.
3. Right-click a folder and choose **Open in Resources Files**. Double-click a file to edit it, or choose **Open in Integrated Terminal** to work in that directory.

**Try it offline.** Run **Resources: Quick Start** from the Command Palette for six interactive examples. The tour uses sample data and leaves your hosts disconnected. Choose **Read the user guide** in the tour to open the illustrated guide bundled with the extension. The interface follows the VS Code display language and supports English and Simplified Chinese.

Already in a Remote-SSH, WSL or Dev Container window? Files uses the current connection. By default, Resources installs the bundled [Remote Helper](docs/getting-started.md#work-in-an-existing-remote-ssh-window) in the background when you open a trusted Remote-SSH folder. In trusted WSL and Dev Container windows, it installs the helper when needed. For Windows SSH, select the host in Files. For WSL and running Docker containers, use [Connect to Environment](docs/getting-started.md#wsl-and-containers).

## Set up a workspace for each task

Open **Resources: Resources Manager · Workspace Profiles…**. In **All Environments**, pick a known environment to browse its folders or scan a specific directory for Git repositories. Adding a folder or repository links its environment to the profile. You can also add an environment on its own.

**Switch Workspace Profile…** opens the chosen profile. By default, Resources connects its linked environments and starts Monitor as each becomes available. Returning to another profile keeps existing connections and stops only the automatic monitoring of environments you leave behind. You can [configure these choices independently](docs/settings.md#connection-and-monitoring).

Browsing profiles and restoring editor tabs leave other machines offline. A profile can also keep [saved searches, commands and port forwards](docs/files.md#manage-profiles) together. You decide when to run them.

## Files and Explorer

<p align="center">
  <img src="docs/images/files-explorer.png" width="100%" alt="Explorer groups the training and results folders by server. The full-page browser shows the contents of training on lab-gpu.">
</p>

Add `lab-gpu:~/training`, `lab-cpu:~/results`, and a local reports folder to one [Resources Workspace profile](docs/files.md#workspace-profiles). Your VS Code workspace stays unchanged. Open each folder in its own tab, split the editor, and copy `metrics.json` between servers with `Ctrl+C` and `Ctrl+V`.

The full-page folder tree follows the active editor. Hide the browser and Explorer takes over. Use [path completion](docs/files.md#navigate-by-path) to jump deeper into a project and [Resources Transfers](docs/files.md#transfer-files) to check the copy.

## Search across workspaces

Use **Resources Search** to search text in the folders of your VS Code workspace and active Resources profile. Pick servers and roots, then open the full search page to combine a content query with file name, size, extension and date filters. **Resources: Go to File** locates a file by name or path. Inside a Files tab, search stays under the current folder.

[Search, indexing and transfer controls](docs/files.md#search-by-name-or-content) · [Cache and relay settings](docs/settings.md#search-and-transfers)

## Remote Monitor

<p align="center">
  <img src="docs/images/monitor.png" width="40%" alt="Monitor on lab-gpu shows CPU, memory, storage and network trends. GPUs 2 and 3 are idle and selected.">
</p>

Check the machine before starting a run. GPUs **2** and **3** are idle, but `/data` is **91% full**. Check where the job will save its checkpoints. Choose **Copy Env Var**, select the two cards, and click **Copy (2)**.

If a card looks idle but still holds memory, use **View Procs** to [find the process](docs/monitor.md#find-a-process). Run the [copied command](docs/monitor.md#select-gpus-for-a-job) in the same shell as your job. It controls which GPUs the job can see without reserving them.

## SSH tunnels across servers

<p align="center">
  <img src="docs/images/ssh-tunnels.png" width="90%" alt="Two Jupyter servers both listen on port 8888. Local ports 8888 and 8889 reach lab-gpu and lab-cpu respectively.">
</p>

Open **SSH Tunnels** and filter by `Jupyter`. Both servers can keep port `8888`. In this example, **127.0.0.1:8888** opens the training notebook and **127.0.0.1:8889** opens the results notebook. With **Auto**, the free local port can change. Use the **Forwarded Address** shown for each host.

[Forward a port](docs/ssh-tools.md#forward-a-port) once and [reuse its saved rule](docs/ssh-tools.md#manage-saved-rules) next time. On Linux you can also [manage services and cron jobs](docs/ssh-tools.md#manage-a-service) or [run a command on selected hosts](docs/ssh-tools.md#run-a-batch-command).

## Git where the code lives

<p align="center">
  <img src="docs/images/git.png" width="100%" alt="The feature/amp branch, commit graph and inline diff show where train.py started using mixed precision.">
</p>

Which revision changed the training loop? Right-click the repository in **Source Control → Repositories** and choose **Open in Resources Git**. Pick a commit in the graph and select **Changes → train.py** to see the patch. Switch to **File Tree** to read the whole file at that revision without changing your checkout.

Git runs on the machine that holds each repository. Keep checkouts from different hosts in separate tabs, [compare revisions](docs/git.md#compare-revisions), [stage individual lines](docs/git.md#stage-and-commit), and [follow a fetch or push](docs/git.md#follow-a-git-task) in Git Activity.

The [illustrated workflow](docs/README.md#example-workflow) uses sample data and the VS Code Light Modern theme. For a source checkout, see [Build and test Resources](docs/development.md).

## Platform support

| Target | Files and Git | Monitor | Terminal |
| --- | --- | --- | --- |
| Local Windows x64 or Linux | Yes | Yes | Local shell |
| Linux over SSH | Yes | Yes | SSH in the selected folder |
| Windows x64 over SSH | Session helper or SFTP, Git for Windows | With collector approval | PowerShell |
| WSL on Windows | Linux tools in the distribution | Yes | Distribution shell |
| Running Linux containers | Docker CLI on this computer or a connected Linux SSH host | Yes | Container shell |
| Current VS Code WSL or Dev Container folder | VS Code Files and Remote Helper for Git | With Remote Helper | VS Code remote terminal |

With the default [Remote Helper Mode](docs/getting-started.md#choose-a-helper-mode), Monitor reuses an existing session or connects directly over SSH. Other direct SSH, WSL and container connections try a temporary helper for Files, commands and Git when Node.js 18+ is available. SSH file access falls back to SFTP if the helper is unavailable. Git runs on the machine that holds the repository. The [getting started guide](docs/getting-started.md#requirements) covers shell, authentication, and GPU dependencies.

## Acknowledgments

- [System Monitor](https://github.com/lcx-0504/sysmonitor) by LiChenxi provided the foundation for the Linux collectors, SSH transport, and monitoring data model.
- [SSH Lite](https://github.com/trantung95/SSHLite) by TungTran (Hybr8) inspired the SSH file workflow and supplied the remote search command builders.
- [Fork](https://git-fork.com/) inspired the Git layout, with the commit graph, changed files, and diff visible together.
- [Argus](https://github.com/Ray-lea/Argus) provides `argus-core` and the sensor service client used by the Windows collector.
- [Files](https://github.com/files-community/Files) inspired the full-page browser's navigation and file management.
- [Monaco Editor](https://github.com/microsoft/monaco-editor) powers the embedded diff. [VS Code Codicons](https://github.com/microsoft/vscode-codicons) supply the interface icons.

## License

The original Resources code and documentation are **source-available** under the [Resources Noncommercial License with No Claude Exclusion](LICENSE). Noncommercial use is free. **Commercial use, including internal business use, paid services, and commercial distribution, requires a [paid written license](COMMERCIAL-LICENSE.md) in advance.**

Section 4 excludes Anthropic, its affiliates, and parties and systems acting for their benefit. Independent users retain their choice of tools for permitted purposes. That choice grants Anthropic no rights to retain or exploit the work. The installed extension includes `LICENSE.txt` and `COMMERCIAL-LICENSE.md`.

The separate Windows collector, including the Argus modifications, uses **AGPL-3.0-or-later**. Its executable exports its source with `--source collector.tar.gz`. The VSIX also includes a complete offline build archive. See [collector instructions](docs/monitor.md#windows-collector-and-sensors) and [third-party notices](THIRD-PARTY-NOTICES.md) for the scope of each license. The Resources payment and No Claude conditions apply only to the original Resources material.

© 2026 [SherlockNolan](https://github.com/SherlockNolan). 
