# Getting started

[User guide](README.md) · [Files](files.md) · [Monitor](monitor.md) · [Connection problems](troubleshooting.md#ssh-and-sign-in)

Resources runs in the local extension host. You can browse a local folder, open a remote repository, and monitor another machine in the same VS Code window.

| Where are you starting? | First step |
| --- | --- |
| A new installation | [Open a local folder](#install-and-try-a-local-folder) or [try the offline tour](#take-the-quick-start-tour) |
| A local window with SSH aliases | [Verify a Linux connection](#connect-a-linux-server) and add the folders you use to a [Resources profile](files.md#workspace-profiles) |
| WSL or a running Linux container | [Connect to an environment](#wsl-and-containers) |
| A folder already open through Remote-SSH, WSL or Dev Containers | [Use the existing connection](#work-in-an-existing-remote-ssh-window) |
| A Windows SSH server | [Start Monitor and approve the collector](monitor.md#windows-collector-and-sensors) |

## Take the Quick Start tour

Quick Start opens once per VS Code profile. Choose **Next** or **Back**, use the left and right arrow keys, or jump to a topic in the navigation list. To reopen the tour, press `Ctrl+Shift+P` and run **Resources: Open Quick Start**.

The six feature pages follow a sample project named `training`. Watch **Files** copy a configuration file to `lab-gpu`, see **Monitor** identify the process using 26 GB of GPU memory, and follow **Git** from a commit to a side-by-side diff. Pause or replay each demo using the controls above it. With reduced motion enabled, each demo shows its result. These examples work offline and never run commands, transfer files or connect to a host.

Try the Files location, foreground refresh interval or automatic fetch options as you go. **Quick Setup** on page seven shows the same choices plus the background refresh interval. It keeps existing custom intervals available. **Apply and Finish** saves only changed values. An existing workspace override for a refresh interval stays in that workspace. Other changes go to user settings. If a write fails, review the named setting and retry. **Skip** or closing the tab discards unsaved choices.

The links below the examples open real VS Code views or your SSH configuration. **All extension settings** opens VS Code Settings, where changes take effect independently of the tour.

## Choose a helper mode

Search VS Code Settings for `@id:resources.remote.helperMode`. The same preference applies to SSH, WSL and containers. It leaves your profile's connection and monitoring choices unchanged.

- **[Auto](#how-auto-works)** is the default. Resources chooses how to connect based on where you open the server or folder.
- **Always** requires a working helper. On a direct connection, check that the remote user can run `node` in a non-interactive shell. In a remote window, install the matching Remote Helper before using Resources for that folder.
- **Never** skips helpers and installation prompts. Direct connections use the original command and file transports. In a remote VS Code window you retain basic file access through VS Code. Resources Git and Monitor for that window require the helper.

Reconnect a direct environment or reload the remote VS Code window to apply a change. Active tasks keep their current transport.

### How Auto works

Look for the **VS Code** label next to the host. It marks the environment that runs the current window's remote extensions. Resources installs its bundled **Remote Helper** only in a trusted remote window and reuses a compatible copy when available.

| What you do | What Auto does |
| --- | --- |
| Open a folder with VS Code **Remote-SSH** | Starts setup in the background as soon as the workspace is trusted. You can browse files immediately. |
| Select an SSH alias in [Monitor](monitor.md#switch-machines-or-pause-sampling) from a local window | Reuses an existing session or starts monitoring over SSH. A new monitoring connection needs no Node.js or Remote Helper installation. |
| Open a folder with VS Code **WSL** or **Dev Containers** | Uses VS Code for files. If the helper is missing, requesting Resources Git, Monitor or another feature that needs it starts installation. |
| Connect directly from **Resources Locations** to SSH, WSL or a container | In a trusted workspace, tries a temporary **session helper**. If it cannot start, Resources uses the environment's standard command and file access, such as SSH and SFTP. |

The **session helper** runs in memory under the connected user with Node.js 18 or later. Files, commands and Git can share it until you disconnect. It installs no files or services. An SSH authentication failure ends the connection attempt. Resources does not replay interrupted writes.

For example, select `lab-gpu` in Monitor from a local window, then open a repository on that server. Git runs over SSH and Resources provides source control. Open the same folder in a trusted Remote-SSH window and Resources can use the [built-in Git provider](git.md#open-a-repository) on that host.

## WSL and containers

In **Explorer → Resources Locations**, expand **WSL** or **Docker / Dev Containers** and choose the first row. You can also run **Resources: Connect to WSL or a Container…**. Opening the tree only shows saved targets. The selector lists environments on demand and selecting one connects it.

- **WSL** uses the distribution's default user. Choosing a stopped distribution starts it. Disconnecting closes Resources sessions and leaves the distribution running.
- **Docker** lists running containers in the active Docker context. Choose Local or a Linux SSH server you already connected in Resources. The Docker CLI and permission to use the daemon are required on that host. The command does not build or start containers. A rebuilt container gets a new ID. Select it again and use **Resources: Forget Environment…** to remove the old entry.
- Open the connected environment in Files, Monitor, Git or SSH Tunnels. Without a session helper, Files needs a Linux shell, base64, and either OpenSSH sftp-server at a standard location or GNU coreutils and findutils. Git uses the environment's Git installation and credentials by default. HTTPS accounts can be authorized separately. A local SSH agent is not forwarded into WSL or containers.
- For port forwarding, install python3 or nc in the target. The listener binds only to 127.0.0.1. The target connection is made when a client connects. This does not publish a Docker port.
- Linux metrics depend on the tools and procfs visible to the user. GPU data requires access to the device and nvidia-smi. Some container metrics reflect the Docker host. Check cgroup limits for the container's own budget.

If VS Code already opened a WSL or Dev Container folder, use the current VS Code connection and the helper workflow below. Use VS Code's Ports view in that window.

## Windows SSH

Select an SSH alias in Resources Locations. Windows OpenSSH needs non-interactive login. File access without a session helper requires the SFTP subsystem. Use a drive path such as `/C:/Users/me/project`. Git requires Windows PowerShell and Git for Windows on the SSH user's PATH, including its bundled Bash. Selecting Monitor requests [separate collector approval](monitor.md#windows-collector-and-sensors).

## Work in an existing Remote-SSH window

Open a folder with VS Code Remote-SSH, WSL or Dev Containers. The current host appears in Resources with a **VS Code** label. With the default Auto mode, the folder is available in Files immediately. Other SSH hosts stay disconnected until you choose them or open a profile that includes them.

The Remote Helper runs commands as the current remote user over the VS Code connection. Git and Monitor share a single setup attempt. If setup fails or takes longer than **30 seconds**, a [notification explains the cause or the stage that timed out](troubleshooting.md#remote-helper-setup).

### What stays available during setup

In [Auto](#how-auto-works), these features also remain available if setup fails.

- **[Files and search](files.md#search-by-name-or-content)** can browse folders, open files and search names or text through VS Code. Content search reads files up to 8 MiB each.
- **[Git](git.md#open-a-repository)** can scan folders and open repositories in VS Code's built-in Git when enabled. Leave the Resources Git tab open so it can reconnect automatically.
- **[SSH Tunnels](ssh-tools.md#forward-a-port)** in a Remote-SSH window uses separate OpenSSH processes.

Monitoring the current **VS Code** host, background indexing, streaming transfers and remote process commands require the helper.

## Requirements

| Task | What you need |
| --- | --- |
| Run Resources | VS Code desktop 1.100 or later on Windows x64 or Linux |
| Connect to a server | The system OpenSSH client and a named entry in your SSH configuration |
| Browse and edit on Linux over SSH | Non-interactive SSH login with Node.js 18+ for the session helper, or a POSIX shell, `base64` and an SFTP subsystem for fallback |
| Use Git | A trusted VS Code workspace and the Git CLI on the machine that holds the repository |
| Monitor NVIDIA GPUs on Linux | A driver and `nvidia-smi` accessible to the account running the collector |
| Monitor Windows over SSH | Windows x64, Windows OpenSSH with cmd or PowerShell, and permission to run Windows PowerShell and a per-user executable |

Resources can coexist with System Monitor and SSH Lite. Each extension manages its own sessions and settings. You can use Resources on its own.

## Install and try a local folder

**Switching from 0.15.0 or earlier?** Disable the old extension and its Remote Helper before enabling the new IDs. Install the bundled helper again on each Remote-SSH host you use. VS Code keeps extension storage and saved credentials separate for the new IDs.

1. Install [Resources from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=SherlockNolan.resources) or search for `@id:SherlockNolan.resources` in Extensions (`Ctrl+Shift+X`). To install offline, download `SherlockNolan.resources-<version>.vsix` from [GitHub Releases](https://github.com/SherlockNolan/Resources-vscode-extension/releases) and choose **… → Install from VSIX…**. Reload the window if prompted.
2. Press `Ctrl+Shift+E`. Under **Resources Locations → Local**, right-click a folder and select **Open in Resources Files**.
3. Press `Ctrl+L`, type a path, and press `Tab` to complete it. Double-click a file to open it in the editor.
4. To try local monitoring, select **Monitor** in the Activity Bar, then **Local · Windows** or **Local · Linux**. Choose **Stop Monitoring** when finished.

You can also run **Resources: Open in Resources Files** from the Command Palette. To use a separate Files icon, turn off [Explorer integration](settings.md#files). If you have a checkout instead of a VSIX, see [Development](development.md).

## Connect a Linux server

Use an existing SSH alias if you have one. Resources reads `~/.ssh/config` and follows `Include` directives. On Windows the default file is `%USERPROFILE%\.ssh\config`. The server list shows explicit names from `Host` lines. A wildcard such as `Host *` can still provide OpenSSH defaults.

To add an alias, run **Resources: Edit SSH Configuration**. The following example uses an optional jump host. Replace the example addresses, user, and key path with yours. For a direct connection, omit the gateway entry and the `ProxyJump` line.

```sshconfig
Host lab-gateway
    HostName gateway.example.org
    User demo
    IdentityFile ~/.ssh/id_ed25519

Host lab-gpu
    HostName gpu.internal.example.org
    User demo
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    ProxyJump lab-gateway

Host lab-cpu
    HostName cpu.internal.example.org
    User demo
    IdentityFile ~/.ssh/id_ed25519
    ProxyJump lab-gateway
```

1. From a local terminal, try `ssh lab-gpu`. On first use, verify the host fingerprint with the server administrator before accepting it. Exit the session.
2. If the key has a passphrase, load it into the SSH agent available to VS Code. Run `ssh -o BatchMode=yes lab-gpu hostname`. A successful test prints the server's name without asking for input.
3. In VS Code, run **Resources: Refresh Environments and Files**. Expand **Explorer → Resources Locations → SSH Servers**. Click the alias to connect, or expand its arrow and choose **Connect**.
4. Open your home directory or `/`. Right-click the project folder and choose **Open in Resources Files**. Use **Open in Integrated Terminal** to start a shell in that directory.

Repeat the connection steps for `lab-cpu` when you need it. Adding aliases to the file leaves them offline. With both connected, try the [two-server workflow](README.md#example-workflow).

For a separate SSH config, set [`resources.sshConfig`](settings.md#connection-and-monitoring) and use the same file with `ssh -F` in your tests. Resources delegates keys, usernames, ports, and jump hosts to OpenSSH.

**Password-only login.** Run **Resources: Open Terminal for Environment…** if you need a password prompt. The terminal is independent. Files, Git over SSH, and Monitor still need a login that works in batch mode. Resources does not save SSH passwords.

## Connect a Windows server

Open **Monitor**, select the alias, and review the **Upload and Run** prompt if it appears. See [Windows collector and sensors](monitor.md#windows-collector-and-sensors) for the cache location and optional sensor requirements. For a shell, use **Resources: Open Terminal for Environment…**. For Files, enable the OpenSSH SFTP subsystem if the session helper is unavailable. For Git, install Git for Windows with its bundled Bash and make git.exe available on PATH.

## Session behavior

| Action | Result |
| --- | --- |
| Start VS Code, restore tabs, browse aliases, or preview a profile | Resources leaves other environments offline. The current VS Code remote window can use its own helper. |
| Open a profile | Connect linked environments and start monitoring each successful connection by default. [Settings](settings.md#connection-and-monitoring) control both steps. |
| Switch profiles | Shared environments stay connected. By default, other connections stay open and their profile-started monitoring stops. |
| Connect a Linux host from Files | Files, Git and server tools can use the session. Monitor starts automatically for members of the open profile if enabled. |
| Select a Linux host in Monitor | Resources reuses its session or connects to that host. |
| Close or hide a monitor tab | An active collector can continue at the background interval. Use **Pause Refreshing** to keep the history without polling. |
| Lose an established connection | Resources can retry a session you opened in this window. A failed first login does not start a retry loop. |
| Choose **Disconnect** | The shared remote session ends. Associated transfers, terminals, and tunnels can stop. Close separate interactive login terminals yourself. |
| Reload or close the window | In-memory trends end. Reopen the sessions and start any saved tunnel rules you need. |

Terminals, port forwarding, the Windows monitor collector and Git operations that forward an SSH agent can still open separate connections. Without a session helper, commands and SFTP may also use separate OpenSSH processes.
