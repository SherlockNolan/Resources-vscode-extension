# <img src="resources/icon.png" width="48" height="48" align="absmiddle" alt=""> Resources

**Files, Git, and system monitoring for local and SSH hosts in one VS Code window.**

Keep a local project open while you edit a training script on one server, copy a checkpoint to another, and check which GPUs are free. Resources uses your system OpenSSH configuration. **You choose which hosts to connect to.** In a Remote-SSH folder, Files uses the current VS Code connection. Install the bundled [Remote Helper](docs/getting-started.md#work-in-an-existing-remote-ssh-window) in that window for Monitor and Git. Other hosts stay offline until you connect.

<!-- repository-preview -->
[Getting started](docs/getting-started.md) · [User guide](docs/README.md) · [Settings](docs/settings.md) · [Troubleshooting](docs/troubleshooting.md)

![Resources showing four GPUs on lab-gpu, the training folder, and SSH tunnels for two hosts](docs/images/overview.png)

*Monitor, Files, and SSH Tunnels with sample data. Both servers run Jupyter on port 8888. Each gets its own local address.*
<!-- /repository-preview -->

## Highlights

- **Work across machines.** Put local and remote folders in a [workspace profile](docs/files.md#workspace-profiles). Open folders in separate tabs, split them side by side, and copy files between hosts. Type a path and press `Tab` to complete it.
- **Find the job using a GPU.** Open [Monitor](docs/monitor.md), pick a card, and jump to its processes. Check CPU, memory, storage, and network trends alongside GPU utilization and VRAM. Select devices to copy a `CUDA_VISIBLE_DEVICES` command.
- **Review Git history in place.** Follow branches in the [commit graph](docs/git.md), compare revisions, and switch between inline and side-by-side diffs next to the file list. Stage individual lines or whole files.
- **Reach a remote service.** [Forward a port](docs/ssh-tools.md#forward-a-port) to localhost, open a terminal in the project folder, or run a command on selected connected servers. Linux hosts can also expose systemd services and the current user's crontab.

## Quick start

On first launch, **Resources Quick Start** follows a sample training project through six short feature pages. Watch a file transfer, trace GPU memory to a process, and review a commit without connecting to a server. On the final **Quick Setup** page, choose where Files appears, how often Monitor refreshes, and when Git fetches. Select **Apply and Finish** to save changes, or **Skip** to discard them. Reopen the tour anytime from the Command Palette with **Resources: Quick Start**.

1. In **VS Code desktop 1.100 or later**, open Extensions, choose **… → Install from VSIX…**, and select the Resources package. The extension ID is `personal.resources`.
2. Open **Explorer → Resources Locations**. Expand **Local** to try it immediately. For a Linux server, expand **SSH Servers** and select an alias from `~/.ssh/config`.
3. Right-click a folder and choose **Open File Browser**. Double-click a file to edit it in VS Code.
4. Open **Monitor** in the Activity Bar and select a machine to start sampling. For Windows SSH hosts, start here.

The interface follows VS Code's display language and supports English and Simplified Chinese. To build from source, see [`docs/development.md`](docs/development.md).

## Platform support

| Target | Files and Git | Monitor | Terminal |
| --- | --- | --- | --- |
| Local Windows x64 or Linux | Yes | On demand | Local shell |
| Linux over SSH | Yes | On demand | SSH in the selected folder |
| Windows x64 over SSH | Unavailable | On demand, with collector approval | Interactive SSH |

Files uses SFTP on Linux SSH hosts. Git runs on the machine that holds the repository. The [getting started guide](docs/getting-started.md#requirements) covers shell, authentication, and GPU dependencies.

## Acknowledgments

- [System Monitor](https://github.com/lcx-0504/sysmonitor) by LiChenxi provided the foundation for the Linux collectors, SSH transport, and monitoring data model.
- [SSH Lite](https://github.com/trantung95/SSHLite) by TungTran (Hybr8) inspired the SSH file workflow and supplied the remote search command builders.
- [Fork](https://git-fork.com/) inspired the Git layout, with the commit graph, changed files, and diff visible together.
- [Argus](https://github.com/Ray-lea/Argus) provides `argus-core` and the sensor service client used by the Windows collector.
- [Files](https://github.com/files-community/Files) inspired the full-page browser's navigation and file management.
- [Monaco Editor](https://github.com/microsoft/monaco-editor) powers the embedded diff. [VS Code Codicons](https://github.com/microsoft/vscode-codicons) supply the interface icons.

## License

© 2026 [SherlockNolan](https://github.com/SherlockNolan). The original Resources code and documentation are **source-available** under the [Resources Noncommercial License with No Claude Exclusion](LICENSE). Noncommercial use is free. **Commercial use, including internal business use, paid services, and commercial distribution, requires a [paid written license](COMMERCIAL-LICENSE.md) in advance.**

Section 4 excludes Anthropic, its affiliates, and parties and systems acting for their benefit. Independent users retain their choice of tools for permitted purposes. That choice grants Anthropic no rights to retain or exploit the work. The installed extension includes `LICENSE.txt` and `COMMERCIAL-LICENSE.md`.

The separate Windows collector, including the Argus modifications, uses **AGPL-3.0-or-later**. Its executable exports its source with `--source collector.tar.gz`. The VSIX also includes a complete offline build archive. See [collector instructions](docs/monitor.md#windows-collector-and-sensors) and [third-party notices](THIRD-PARTY-NOTICES.md) for the scope of each license. The Resources payment and No Claude conditions apply only to the original Resources material.
