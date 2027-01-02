# Resources user guide

[How Resources works](design.md) · [Installation and SSH setup](getting-started.md) · [Settings](settings.md) · [Troubleshooting](troubleshooting.md)

Resources brings local folders, remote compute, forwarded services, and Git repositories into one VS Code window. Start with [a local folder](getting-started.md#install-and-try-a-local-folder), [a Linux server](getting-started.md#connect-a-linux-server), or [your current Remote-SSH window](getting-started.md#work-in-an-existing-remote-ssh-window).

Use the Command Palette (`Ctrl+Shift+P`) to search for **Resources** or **Resources Git**. The guide uses English command names. The four illustrated walkthroughs use VS Code Light Modern and sample data.

## Where to start

| I want to… | Open in VS Code | Guide |
| --- | --- | --- |
| See which environments are available and choose a profile | **Resources: Resources Manager · Workspace Profiles…** | [Environments and profiles](design.md#environments-and-profiles) |
| Use an SSH alias, key, or jump host | **Resources: Edit SSH Configuration** | [Connect a machine](getting-started.md#connect-a-linux-server) |
| Check when Resources installs the Remote Helper | **Settings** → `@id:resources.remote.helperMode` | [How Auto works](getting-started.md#how-auto-works) |
| Keep a set of project folders together | **Explorer → Resources Workspace** | [Workspace profiles](files.md#workspace-profiles) |
| Browse a directory or edit a remote file | **Resources: Open in Resources Files** | [Files and shortcuts](files.md) |
| Find a file by name or a line of code | **Resources: Go to File** or **Resources Search** | [Search scope and filters](files.md#search-by-name-or-content) |
| Copy a folder to another server | **Explorer → Resources Transfers** to track the copy | [Transfers](files.md#transfer-files) |
| See who is using a GPU | **Monitor → Overview → View Procs** | [Processes](monitor.md#find-a-process) |
| Pick GPUs for a new job | **Monitor → Overview → Copy Env Var** | [CUDA selection](monitor.md#select-gpus-for-a-job) |
| Review a commit or stage part of a file | **Resources Git: Open Git Repository…** | [Git](git.md) |
| Check authorization or a failed push | **Resources Git: Show Git Activity** | [Accounts and activity](git.md#accounts-and-access) |
| Open a forwarded service | **Resources: Manage SSH Tunnels** | [SSH tunnels](ssh-tools.md#forward-a-port) |
| Manage a service, edit cron, or run a batch command | **Monitor** on a connected Linux host | [Server tools](ssh-tools.md#manage-a-service) |
| Change defaults for one host or repository | **Preferences: Open User Settings (JSON)** | [Settings reference](settings.md) |

## Example workflow

You train a model on one Linux server and analyze its metrics on another. Your local VS Code window stays open throughout. Substitute your own aliases and directories for the examples below.

| Location | What lives there | How you reach it |
| --- | --- | --- |
| Local computer | Reports and the browser you use for Jupyter | **Explorer → Resources Locations → Local** |
| `lab-gpu` | `~/training`, the Git checkout, four GPUs and a training notebook | **Resources Workspace → lab-gpu → training** |
| `lab-cpu` | `~/results`, the analysis notebook and copied metrics | **Resources Workspace → lab-cpu → results** |

1. **[Put both folders in Explorer](files.md#workspace-profiles).** Connect the two hosts and create the `Training` profile. Group the roots by host so you can always tell which machine will receive a save.
2. **[Check the training code](git.md#compare-revisions).** Open Git from the training folder. Review the commit that enables mixed precision, then check for uncommitted changes before launching the job.
3. **[Choose the devices](monitor.md#select-gpus-for-a-job).** Check the output volume and free VRAM on `lab-gpu`. Copy the GPU selection, choose **Open in Integrated Terminal** on `training`, and paste the command into the shell that will run your script.
4. **[Transfer the results](files.md#transfer-files).** Open both folders in separate Files tabs. Copy `metrics.json` from `training` to `results` and confirm completion in **Resources Transfers**.
5. **[Open both notebooks](ssh-tools.md#forward-a-port).** Forward each server's Jupyter port. Use the address in the `lab-cpu` row to inspect the copied metrics. Stop the listeners when you finish.

To explore the interface without connecting a server, run **Resources: Quick Start**. Its examples are self-contained.

[Build and test Resources](development.md) · [Orca Quick Commands](orca.md)
