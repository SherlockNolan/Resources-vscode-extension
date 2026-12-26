# Resources user guide

[Installation and SSH setup](getting-started.md) · [Settings](settings.md) · [Troubleshooting](troubleshooting.md)

Use the Command Palette (`Ctrl+Shift+P`) to search for **Resources** or **Resources Git**. This guide uses the English command names. Screenshots show the extension with sample hosts and data.

## Where to start

| I want to… | Open in VS Code | Guide |
| --- | --- | --- |
| Use an SSH alias, key, or jump host | **Resources: Edit SSH Configuration** | [Connect a machine](getting-started.md#connect-a-linux-server) |
| Keep a set of project folders together | **Explorer → Resources Workspace** | [Workspace profiles](files.md#workspace-profiles) |
| Browse a directory or edit a remote file | **Resources: Open File Browser** | [Files and shortcuts](files.md) |
| Copy a folder to another server | **Explorer → Resources Transfers** to track the copy | [Transfers](files.md#transfer-files) |
| See who is using a GPU | **Monitor → Overview → View Procs** | [Processes](monitor.md#find-a-process) |
| Pick GPUs for a new job | **Monitor → Overview → Copy Env Var** | [CUDA selection](monitor.md#select-gpus-for-a-job) |
| Review a commit or stage part of a file | **Resources Git: Open Git Repository** | [Git](git.md) |
| Check authorization or a failed push | **Resources Git: Show Git Activity** | [Accounts and activity](git.md#accounts-and-access) |
| Open a forwarded service | **Resources: Manage SSH Tunnels** | [SSH tunnels](ssh-tools.md#forward-a-port) |
| Manage a service, edit cron, or run a batch command | **Monitor** on a connected Linux host | [Server tools](ssh-tools.md#manage-a-service) |
| Change defaults for one host or repository | **Preferences: Open User Settings (JSON)** | [Settings reference](settings.md) |

## Example workflow

Suppose your code is under `~/training` on `lab-gpu`, and you want to review results on `lab-cpu`.

![The Training workspace combines two servers in Files, with Monitor on the left and SSH Tunnels below](images/overview.png)

1. [Connect both aliases](getting-started.md#connect-a-linux-server). Open the source and destination folders in separate Files tabs and drag one tab to the side of the editor.
2. In the source tab, choose **Open Git Repository**. Select **Working Tree Changes** to check the script before you run it.
3. Select **Monitor This Server** in Files. In **Overview**, check available storage, then select GPUs and copy the environment command.
4. Use **Open Terminal Here** in the project folder. Paste the command into the terminal where you will start the job.
5. If a service such as TensorBoard is running on the server, [forward its port](ssh-tools.md#forward-a-port). Copy the results to the second tab and check **Resources Transfers** before disconnecting.

For a local-only workflow, start under **Local** and select the local machine in Monitor. SSH configuration is optional.

[Build and test Resources](development.md)
