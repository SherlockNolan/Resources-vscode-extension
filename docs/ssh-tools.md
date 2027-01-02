# Terminals, tunnels, and server tools

[User guide](README.md) · [Connect a machine](getting-started.md) · [Troubleshooting](troubleshooting.md)

## Open a terminal

Right-click a folder in Resources and choose **Open in Integrated Terminal**. The terminal starts in that directory, locally or on a connected Linux host. Repeat the command for another terminal tab. Remote terminals opened this way belong to the host session and close when you disconnect.

For a password prompt or a Windows SSH shell, run **Resources: Open Terminal for Environment…**. Close that separate login yourself. It does not authenticate Files or Monitor.

## Forward a port

Suppose Jupyter listens on `127.0.0.1:8888` on each of two servers. You can open both notebooks in a local browser without changing either server's port.

![SSH Tunnels groups four running rules by server. Jupyter on lab-gpu uses local port 8888 and Jupyter on lab-cpu uses 8889.](images/ssh-tunnels.png)

Read each row from **Remote Port** to **Forwarded Address**. The server heading identifies the machine running the application. The forwarded address is the one to use on your computer.

1. Run **Resources: Manage SSH Tunnels** or open the **SSH Tunnels** panel. Choose **Add Port** beneath a server's port list, or use the add icon in the toolbar.
2. Use the form at the bottom of the server's list. If you opened the form from the toolbar, select `lab-gpu`. If it is offline, choose **Connect**. Windows SSH also supports connecting through Files. For WSL or a running container, first [select the environment](getting-started.md#wsl-and-containers).
3. Set **Remote Port** to `8888`. Leave **Local Port** on **Auto** and optionally name the rule `Jupyter`. For a destination reachable from the SSH host at a different address, use **Advanced → Remote Host**.
4. Choose **Forward Port**. Read **Forwarded Address** in the panel. Click the address to open it over HTTP or choose **Copy Address** for another client.
5. Repeat for `lab-cpu` with the same remote port. Select **All Servers** and filter by `Jupyter` to see both paths together.

| Open on your computer in this example | SSH host | Service on that host |
| --- | --- | --- |
| `http://127.0.0.1:8888` | `lab-gpu` | Jupyter on port `8888` |
| `http://127.0.0.1:8889` | `lab-cpu` | Jupyter on port `8888` |

Local listeners bind to `127.0.0.1`. **Auto** tries the remote port number first and can pick another free local port if it is busy. **8889 is an example.** Check the panel after a restart before reusing a bookmark. When you specify a busy port yourself, review the suggested alternative.

**Running** means the local listener is ready. Start the application separately on the remote host. For HTTPS or a service that requires a path or token, use the forwarded address with the application's own URL details.

## Manage saved rules

- Filter the panel by server, port, or rule name. Double-click a name to rename it. Use **Tunnel Actions** to edit, restart, inspect an error, or delete the rule.
- **Stop** closes the listener and keeps the rule. **Delete Rule** removes the saved entry after confirmation.
- After an unexpected drop, a running tunnel can resume when its original session reconnects. After a deliberate disconnect or a window reload, reconnect and choose **Start** yourself.

Rules are saved locally. Opening this panel leaves offline hosts disconnected. VS Code's built-in **Ports** view manages its own entries separately.

## Manage a service

The following tools use connected Linux SSH hosts and the login user's permissions. They do not request elevated access.

Run **Resources: Manage Services**, select a host and a systemd service, then choose `status`, `start`, `stop`, or `restart`. Review the host and unit before confirming a change. Look in **Output → Resources · Commands** for the result.

If systemd is unavailable, as it often is in a container, use the terminal to inspect the process manager that the target actually runs.

## Edit scheduled tasks

1. Run **Resources: Edit Scheduled Tasks** and select a connected host with `crontab`.
2. Edit the current user's crontab in the text editor. Keep that editor active and choose **Save the crontab on …** in the status bar.
3. Review the diff and confirm. If someone changed the remote crontab in the meantime, reopen it and reconcile the edits.

Saving an empty crontab clears that user's scheduled entries. Closing the draft without applying it leaves the remote schedule unchanged.

## Shell environment and snippets

Right-click a connected host and select **View Shell Environment**. The names and values come from a new shell on that host. A running training process can have different values. Type a name to narrow the list. Select a masked value to inspect just that variable.

**Manage Command Snippets…** stores named shell commands and working directories in the current Resources profile on this computer. Keep credentials out of snippets. Select a snippet to edit, remove or run it. You can change the command and working directory before confirming the list of hosts.

## Run a batch command

Run **Resources: Run Command on Multiple Servers…**. Choose **New Batch Command** and select one or more connected Linux hosts. Try a read-only check such as

```sh
hostname && df -h /
```

Review the full target list and command, then choose **Run**. Resources runs the command on the selected hosts in parallel. **Output → Resources · Commands** groups output and exit status by host. Canceling a batch cannot undo changes a command has already made.
