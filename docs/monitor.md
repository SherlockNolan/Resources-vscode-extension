# Monitor

[User guide](README.md) · [Refresh settings](settings.md#connection-and-monitoring) · [Missing metrics](troubleshooting.md#monitoring)

Open **Monitor** in the Activity Bar. Choose **Local · Windows**, **Local · Linux**, an SSH alias, a WSL distribution, or a Docker container to start sampling. To keep the monitor beside your code, choose **Open in Editor** and move the tab to another editor group.

The scope menu offers **Current Workspace**, **All Environments**, **Connected Only** and **Favorites**. Choose **Manage Environments…** at the bottom of the menu to open the environment manager. Filtering temporarily expands matching groups. Press Esc to clear the filter and restore the previous folds.

In a trusted window, **All Environments** lists installed WSL distributions on Windows and containers on the active local Docker engine. Hover over a group heading or focus it with the keyboard to refresh the list or choose a target with **+**. To choose a container on another machine, first connect its Linux SSH host. Discovery alone does not start monitoring. Stopped containers must be started externally before they can be monitored.

<p align="center">
  <img src="images/monitor.png" width="414" alt="Overview on lab-gpu with GPU selection active. GPUs 2 and 3 are idle, and the data volume is 91 percent full.">
</p>

**Read the host before you launch.** The average GPU utilization here is 33%, but two cards are already in use. Cards 2 and 3 each have 48 GB free. The more immediate limit may be disk space. If checkpoints go to `/data`, compare their expected size with the **98.0G available** on that mount.

The example shows [GPU selection](#select-gpus-for-a-job). Press `Esc` to return to the normal cards and their process controls.

## Switch machines or pause sampling

With [Auto](getting-started.md#how-auto-works), the connection depends on the target you select.

- When you select an **SSH alias in a local window**, Monitor reuses an existing session or connects over SSH without starting a temporary session helper. Windows targets may still ask for [collector approval](#windows-collector-and-sensors).
- Monitoring the **current host marked VS Code** requires the Remote Helper. Setup starts when you open a trusted Remote-SSH folder. In a trusted WSL or Dev Container window, selecting the host starts setup if needed. See [Remote Helper setup](troubleshooting.md#remote-helper-setup) if monitoring does not start.

Sampling starts by default when the helper connects. Disable `resources.remote.autoMonitor` to start manually. Stopping collection on a host marked **VS Code** keeps the window and its connection open.

Opening a [Resources profile](files.md#workspace-profiles) starts monitoring its available members by default. Turn off `resources.profiles.autoMonitor` for manual sampling. With automatic connection disabled, Monitor waits until you connect each member.

Click the machine name at the top to switch targets. Each active target keeps up to 30 minutes of samples in memory. Choose **1 min**, **5 min**, **10 min**, or **30 min** to change the time span behind the cards.

| Action | Effect |
| --- | --- |
| Show the target in a focused VS Code window | Refresh every second by default |
| Switch away, hide the panel, or unfocus the window | Continue sampling every 5 seconds by default |
| **Pause Refreshing** | Suspend sampling and retain the current view. Select **Resume Refreshing** to continue. |
| **Stop Monitoring** | End collection while keeping file access, terminals and port forwards available |
| **Disconnect** on a server connected through Resources | Close the remote session, including any shared Linux Files connection |

Set the foreground refresh interval from the Monitor toolbar. Use **Monitor Settings** beside the dropdown to enter a custom interval, set the background refresh interval, or change how many minutes of history are kept and shown. To suspend sampling temporarily, use **Pause Refreshing**. Reloading VS Code clears the session history.

## Read the overview

- **CPU and Memory** show current usage. Linux also shows 1, 5, and 15 minute load averages. When available, the information buttons show cgroup limits or Windows sensor readings.
- **Storage** shows capacity and disk throughput. On Linux, the summary shows up to three mounts, starting with `/` and then the volumes with the highest percentage used. Gray segments show reserved space. Use **Show all … mount points** for the full list.
- **Server Network** measures the target's traffic. **Local SSH** shows traffic and latency for the SSH connection when available. The two rates measure different things.
- **GPU** summarizes utilization and memory across cards. Each card shows current activity, memory usage, and available process information. The information button exposes readings such as temperature and power when the driver supplies them.

Usage bars switch to the warning color at 70% and the danger color at 90%. They animate over half a second unless reduced motion is enabled. Check both utilization and VRAM. A job can hold memory while it waits for data and utilization falls to zero.

## Find a process

1. Choose **View Procs** on a GPU card to open **Processes** with that GPU selected. Clear the GPU chip to see other processes.
2. Use **Apps** to group related processes, **Tree** to follow parent and child processes, or **List** to compare individual PIDs. Search by PID, user, command, or GPU. Sort by CPU, memory, or VRAM.
3. For a recognized `tmux` or `screen` session, use the terminal icon to attach. Process command lines may contain sensitive arguments. Check them before sharing screenshots.

![GPU 0 filter above a process list with one match, python train.py under the demo account using 7.4 GiB of VRAM.](images/gpu-processes.png)

Here **1 / 24** means one process matches the **GPU 0** filter. The command `python train.py` belongs to `demo`. Its **7.4 GiB** on GPU 0 and **9.1 GiB** of system memory are separate allocations.

**End Process…** requires confirmation. Resources checks the process identity again before acting with your account's permissions. Linux checks the PID and start time against `/proc` and sends `SIGTERM`. Windows checks the PID and creation time.

On Linux, the process view includes up to 8,192 regular process rows, with priority given to resource-intensive jobs and session processes. The GPU driver can report additional PIDs.

In a container, a driver-reported PID may belong to the host's process namespace. If Resources cannot verify its identity, you may see only VRAM usage with no option to end the process. Missing `ss` affects SSH counters and latency. NVIDIA GPU data comes from `nvidia-smi` on Linux.

## Select GPUs for a job

1. In **Overview**, select **Copy Env Var**.
2. Click each GPU you want to include. Click a selected card again to remove it. Press `Esc` to cancel.
3. Select **Copy (2)** for the two devices in the [overview example](#monitor). Open a terminal on the same host and run the copied command before starting the job in that shell.

For CUDA indices 2 and 3, the Linux command is

```sh
export CUDA_VISIBLE_DEVICES=2,3
```

The Windows PowerShell equivalent is

```powershell
$env:CUDA_VISIBLE_DEVICES='2,3'
```

On Windows the collector uses NVIDIA's NVML device indices, which can differ from the displayed adapter numbers. Only devices with a known CUDA index can be included. Copying the command leaves the shell unchanged until you run it. It does not reserve the GPUs.

## Windows collector and sensors

The extension bundles an Argus-based Windows x64 collector. Basic monitoring works without installing the Argus app.

For remote Windows, the first use of a new collector build asks you to **Upload and Run**. Resources verifies the executable and caches it in `%LOCALAPPDATA%\Resources\Monitor\<SHA256>.exe` on the target. The process exits on disconnect. You can remove the cached file after monitoring stops. Resources installs no service or driver.

CPU temperature and motherboard fan readings depend on hardware support, **Kernel Sensors** enabled in Argus on the monitored machine, its authorized sensor service, and PawnIO. Select the information button on the CPU card to check sensor status. GPU readings depend on the graphics driver.

### Get the Windows collector source

The standalone collector and its modifications use AGPL-3.0-or-later. You can get its corresponding source free of charge. Run **Developer: Open Extensions Folder** and open the Resources installation directory. Extract `dist/resources-monitor-source.tar.gz` into an empty directory. It includes the Rust dependencies, build instructions, upstream notices, and the license in `argus/LICENSE`.

If you only have the cached executable on a Windows server, use its actual path in PowerShell. Choose a new output filename in a writable directory.

```powershell
& "$env:LOCALAPPDATA\Resources\Monitor\<SHA256>.exe" --license
& "$env:LOCALAPPDATA\Resources\Monitor\<SHA256>.exe" --source collector.tar.gz
```

The exported archive includes the modified sources and `Cargo.lock`. Its build can fetch registry dependencies. The [full archive](development.md#windows-collector-builds) also works offline.
