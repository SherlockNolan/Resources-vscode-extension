# Troubleshooting

[User guide](README.md) · [Settings](settings.md)

## SSH and sign-in

Run these checks in a **local** terminal under the account that runs VS Code. Replace `lab-gpu` with your alias. If you changed [the SSH config path](settings.md#connection-and-monitoring), pass the same file to each command with `-F`.

```sh
ssh -G lab-gpu
ssh -o BatchMode=yes lab-gpu hostname
```

The first command prints the effective configuration. Check the hostname, user, port, identity file, and jump host. The second connects to that one host and should print its name without prompting.

| Symptom | What to check |
| --- | --- |
| The alias is missing | Add an explicit `Host lab-gpu` entry to the config or an included file. Run **Resources: Refresh Environments and Files**. |
| SSH works in a terminal but the batch check fails | Connect interactively once to verify the host key. Use `ssh-add -l` to check the identities in the agent available to VS Code. Check any jump host as well. |
| A terminal accepts a password, but Files still fails | Set up [non-interactive login](getting-started.md#connect-a-linux-server). An interactive terminal has its own authentication session. |
| A restored tab says the host is offline | Select the host to connect again. Restoring tabs and profiles leaves machines offline. |
| The server is Windows | Start monitoring from **Monitor** and review the collector prompt. See [Windows SSH](getting-started.md#windows-ssh) for SFTP and Git requirements. |

## Remote Helper setup

Check the host label first. [Auto](getting-started.md#how-auto-works) installs the Remote Helper in trusted remote windows. Selecting an SSH alias in Monitor from a local window can start sampling without installing it.

If setup fails or takes longer than **30 seconds**, the notification names the host and shows the error or the stage that timed out.

| What you see | What to do |
| --- | --- |
| The handshake or VS Code extension installation timed out | Check that the remote window is still connected and choose **Retry**. VS Code may finish the original installation later. Resources reconnects automatically. |
| VS Code reports an installation error | Address the reported cause on the named host, then choose **Retry**. If you dismissed the notification, run **Resources: Install Remote Helper in Current Remote Window**. |
| The helper installed but did not activate | Choose **Reload Window** if offered. If activation timed out, choose **Retry** to check again. |
| Files works but the current VS Code host has no samples | Check Workspace Trust, [Remote Helper Mode](getting-started.md#choose-a-helper-mode) and `resources.remote.autoMonitor`. If automatic sampling is off, select the host in Monitor. |

While waiting, you can still [browse and search files or use built-in Git](getting-started.md#work-in-an-existing-remote-ssh-window) in Auto mode.

## Files and transfers

- **No Files icon.** Open **Explorer → Resources Locations**. To use a separate Activity Bar icon, turn off `resources.files.integrateInExplorer`.
- **A folder will not open.** On a Linux target, test `sftp lab-gpu` from a local terminal. Try `ls` and then `bye`. If the shell works but SFTP fails, check the server's SFTP subsystem. Resources retries a timed-out directory read once on a fresh channel while the host is connected.
- **A large directory looks incomplete.** Check for **Load more** or **Retry loading**. [Directory batches](files.md#large-directories) also limit sorting, selection, and path suggestions. Check the hidden files toggle for names beginning with a dot.
- **A save fails.** Keep a separate copy of your edits. Check whether the remote file changed and whether you can create and rename files in its parent directory. See [remote saves](files.md#edit-a-remote-file) for the SFTP requirements.
- **A transfer stops.** Open **Resources Transfers** and inspect the error and both folders. Check available space, permissions, symbolic links, and, for cross-host moves, the availability of `sha256sum`. Keep the source until you have verified the destination.

## Monitoring

| Symptom | What to check |
| --- | --- |
| No samples or a slower refresh rate | Select a target and check **Resume Refreshing**. Background targets use a longer [refresh interval](settings.md#connection-and-monitoring). |
| `ss: not found` | The Linux `ss` utility supplies SSH connection statistics. Other collectors can continue. If SSH statistics are needed, ask the host administrator about the `iproute2` package or its equivalent. |
| Linux GPU cards are missing | Run `nvidia-smi` as the same user, inside the same container or SSH environment. Check that the driver and devices are visible there. |
| GPU memory is in use but the process is missing or cannot be stopped | Choose **View Procs** and clear other filters. A container can see GPU memory owned by a PID outside its process namespace. Resources requires a verifiable process identity to enable termination. |
| Windows fan speed or CPU temperature is missing | Check the CPU information button on the monitored machine. See [Windows collector and sensors](monitor.md#windows-collector-and-sensors). |
| Service or scheduled task controls are unavailable | Check whether the Linux host runs systemd or provides `crontab`. In a minimal container you can still use the [terminal and batch commands](ssh-tools.md#run-a-batch-command). |

## Git and tunnels

- **A repository is missing.** Check Workspace Trust and run `git --version` on the machine that owns the checkout. Connect the host, then run **Resources: Open Git Repository…** and choose the root directory.
- **Fetch or push fails after SSH login.** Open [Accounts and Access](git.md#accounts-and-access) and test the credential source for the exact remote URL. Verify the push URL separately if configured.
- **Git Activity shows Result unknown.** Reconnect, refresh the working tree, and check the relevant commit or remote reference before repeating a write. The first operation may have completed.
- **A tunnel is running but the page will not load.** Use the actual **Forwarded Address** from [SSH Tunnels](ssh-tools.md#forward-a-port). Check that the service is listening at the configured destination from the SSH host and that the URL uses the right protocol and path. If the local port is occupied, select **Auto**.

When reporting a problem, include the Resources and VS Code versions, the local and target operating systems, the action that failed, and the exact error. Remove tokens, private paths, hostnames, and confidential command arguments from logs and screenshots.
