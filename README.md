# Resources

在 VS Code 桌面版中管理文件和 Git 仓库，按需监控 Windows、Linux 本机和 SSH 主机。扩展 ID 为 `personal.resources`，运行在本机扩展宿主中，支持与原版 System Monitor 和 SSH Lite 并存。

## 开始使用

1. 按 Ctrl+Shift+E 打开资源管理器，展开 **Resources 位置**（Resources Locations）。在「本机」浏览磁盘，或在「SSH 服务器」下单击要连接的别名。默认读取当前用户的 `~/.ssh/config` 和 Include。修改配置后点刷新。
2. 右键目录选择「打开文件浏览器」。也可以从命令面板查找 `Resources`。双击目录进入，按 Ctrl+Enter 在新标签中打开所选目录，拖动标签到另一个编辑器组可并排操作。
3. 在 **Monitor** 点击 **Local · Windows**、**Local · Linux** 或一个 SSH 别名后开始采样。打开面板、恢复标签页和列出别名都不会启动采集。点击目标名称切换主机。Linux SSH 可复用 Files 的连接。
4. 在 Files 的服务器行或 Monitor 顶部断开。关闭面板只会转入后台采样。可用暂停按钮保留本次曲线。

## 连接和权限

- 只读取别名就能列出服务器。启动和恢复标签页时均不发起 SSH。只有本窗口内手动连接成功后意外掉线的会话才会重试。首次登录失败、主动断开和关闭窗口均不会重新连接。原插件独立运行，各自遵循其设置。
- 使用系统 OpenSSH。认证、密钥、ssh-agent、ProxyJump、HostName、User 和 Port 交给系统处理。常规连接使用 BatchMode，扩展不保存密码。新主机需先在交互终端核对主机指纹。仅密码登录可使用「交互式」入口，Files 和 Monitor 需要可非交互登录的配置。
- 每台主机共享逻辑会话。监控按需使用持久命令通道，SFTP、终端和转发使用独立的 ssh.exe 子进程。终端与转发随关联的会话关闭。单独打开的交互登录终端由用户关闭。
- 远程 Files 和 Git 面向带 POSIX shell、base64 和 SFTP 子系统的 Linux 主机。Windows SSH 支持 Monitor 和交互式终端。操作沿用 SSH 用户权限。请仅使用自己信任的 SSH 配置。

## Files

### 工作区组合

Resources 工作区、位置和传输默认放在原生资源管理器里。首次使用时若分区已折叠，点击分区标题展开。关闭设置 `personalResources.files.integrateInExplorer` 即可恢复独立 Files 图标。切换布局不移动目录或断开 SSH。

- 在 **Resources 工作区**（Resources Workspace）标题栏点击「切换工作区组合」，选择已有组合或新建。更多操作里可以重命名或删除组合。组合保存在 Resources 中，当前 VS Code 工作区记住自己的选择，无需修改 `.code-workspace`。
- 右键原生 Explorer 或 Resources 目录选择「添加文件夹到 Resources 工作区」。也可使用全页 Files 的「将当前文件夹添加到 Resources 工作区」按钮，或从工作区标题栏添加本机目录、已连接服务器路径和收藏。移除项目只移除入口。
- 「分组和排序」可按服务器分组，平铺时可切换主机名前缀和灰色后缀。项目支持拖动排序、名称、最近访问和常用优先。拖动项目根到另一项目根只调整顺序。目录内容支持名称、修改时间、类型和大小，可选降序，文件夹始终在前。
- `personalResources.files.autoReveal` 默认开启。全页 Files 可见时由页内目录树跟随当前目录。分屏编辑文件时，页内树定位到文件所在目录，右侧列表保持原位置。关闭或切走全部 Files 标签后，由 Resources 侧栏跟随当前文件。侧栏标题栏的靶心按钮可暂停跟随，也能从编辑器标签右键「在 Resources 中定位」。
- 全局收藏独立于工作区组合。「最近访问」保留最近 30 个目录。全页 Files 切换主机时优先返回该主机上次访问的目录，失效时回到主目录。位置菜单可清除最近目录和访问次数。离线目录保留入口，点击连接后才能浏览。

### 浏览和传输

- 全页左栏的「快速访问」保留主目录和盘符，并同步当前工作区组合、收藏夹和最近访问。下方目录树只列出本机和已连接的服务器。点箭头展开或折叠，点目录名在当前标签中打开。靶心按钮定位当前目录，拖动右边界调整宽度，工具栏第一个按钮可隐藏或显示左栏。
- Ctrl+F 聚焦全页搜索框，默认按文件名搜索，点框左侧的文档图标切换为内容搜索。框内的 `Aa`（Alt+C）、`ab`（Alt+W）、`.*`（Alt+R）分别切换区分大小写、全字匹配和正则表达式，可组合使用。按 Enter 搜索，查看结果时切换选项会重新搜索，Esc 退出。
- 文件名正则只匹配名称，内容正则逐行匹配。本机使用 JavaScript 正则，SSH 优先使用服务器的 `grep -P`，不支持时使用 `grep -E`。跨主机建议使用通用写法，如 `^train[0-9]+\.py$`。
- 单击地址栏空白处、点击铅笔或按 Ctrl+L 编辑路径。输入时会列出当前主机的文件夹和文件。用 ↑ / ↓ 选择，Tab 补全并继续列出子目录，Enter 进入目录或用编辑器打开文件，Esc 取消。支持绝对路径、相对路径和 `~`。当有很多匹配时列出前 120 项。

- 全页支持地址栏、面包屑、收藏、隐藏文件、列表和图标、列宽调整、文本及图片预览、按名称或内容搜索。侧栏支持拖放。Alt+← / → 浏览历史，Alt+↑ 到父目录，Ctrl+L 编辑路径，Ctrl+F 搜索，F5 刷新，F2 重命名，Ctrl+Shift+N 新建目录。
- `personalResources.files.directoryPageSize` 默认每批读取 10,000 项，设为 0 一次读取整个目录。全页和侧栏对同一路径共享读取，可选择「加载更多」或取消。排序、路径候选和全选基于已加载的项目，搜索仍可查找整个目录。
- 支持 Ctrl、Shift 多选以及 Ctrl+C / X / V。可从 Windows 资源管理器复制文件并粘贴至 Files。跨主机传输由本机分块中转。下载时选择本机目标目录。取消、失败和已完成任务见「传输任务」。跨主机剪切在 SHA-256 校验后才清理源文件，需要远端 sha256sum。中断时已提交的文件可能保留。递归传输遇到符号链接或特殊文件时会中止任务，防止意外跟随链接。
- 文件在 VS Code 原生编辑器中打开，远程使用 `resources-ssh` 文件系统。保存前核对远端内容，在同一目录写临时文件再重命名。覆盖远程文件要求 SFTP 支持 OpenSSH 的原子重命名，并要求目录可写。保留基本权限位，原文件的 ACL、硬链接关系和扩展属性不保证保留。
- 大于 32 MiB 的远程文件可预览末尾 256 KiB 或直接下载。搜索最多展示 300 条结果，本机内容搜索跳过大于 4 MiB 的文件和二进制文件。远程删除是永久操作，需要确认。

## Remote Git

在原生「源代码管理 → 存储库」（Source Control → Repositories）列表中，点击仓库行上的预览图标，或右键仓库名选择「在 Resources 中打开全页 Git」（Open Full-Page Git in Resources）。如果看不到列表，右键「源代码管理」标题并勾选「存储库」。侧栏较窄时，行内按钮可能收在「…」中。入口直接打开选中的本机 Git 仓库或已连接的 Resources 仓库，再次打开会切回已有标签页。

Git 界面跟随 VS Code 的显示语言，支持简体中文和英文，其他语言回退到英文。可通过命令面板的「配置显示语言」（Configure Display Language）切换。仓库名、提交信息和 Git 命令输出保留原文。

按 Ctrl+Shift+G 打开「源代码管理」里的 **Resources 仓库**。可从本机或已连接的服务器打开、初始化、克隆或扫描仓库，也可以在 Files 文件夹右键菜单或全页工具栏中点「打开 Git 仓库」。点击星标收藏仓库。同名目录按 SSH 别名和仓库根路径区分。扫描和收藏只保存入口，打开仓库后才读取 Git 状态。未连接的主机在恢复标签页时仍保持离线。

- 每个仓库独立开页，可以拖至另一个编辑器组。拖动分隔线调整大小，悬停后用箭头折叠，双击恢复默认比例。关闭编辑器标签后仓库仍留在侧栏，需要停止该仓库的刷新时，在仓库树中点「关闭仓库」。
- 左侧选择工作区或查看全部提交。单击分支筛选历史，双击本地分支切换。搜索支持提交信息、SHA 和 `author:姓名`。Ctrl+单击设置比较基准，再选择另一条提交。合并提交可切换父提交。右击提交、分支、标签、Stash 或 Worktree 查看相应操作。顶部「…」也提供完整的操作列表。
- 提交图中，外圈标记 HEAD，空心圆表示合并提交。分支标签跟随所在轨道的颜色，指向同一提交的分支同色。文件列表中绿色 `+` 表示新增行，红色 `−` 表示删除行。
- 单击历史、工作区或暂存区的变更文件，在文件列表右侧预览差异。内嵌 Monaco 编辑器使用 VS Code 的主题颜色和编辑器字体，支持行内、并排和跳转到上一处、下一处更改。预览只读，点铅笔可单独编辑工作区文件。
- 工作区可按文件暂存。选中文件后，在列表上方选择按块或行暂存、取消暂存或丢弃，在 VS Code 多选框中勾选整块或单行。新文件可按行暂存，重命名、二进制和模式变化使用文件级操作。提交只包含暂存区。单击冲突文件对比当前和传入版本，也可分别与共同祖先比较。点「编辑合并结果」编辑，保存后标记已解决并继续。交互式变基从所选基准之后的线性提交开始，支持排序、改写提交信息、合并、编辑和丢弃。
- 底部 **Git 活动** 可查看本扩展发起的用户任务和后台任务，按服务器和仓库筛选、检查实际 Git 子命令、进度、退出码及错误。为保护隐私，文件正文和凭据读取只记录摘要，输出为有界缓冲。可停止任务、取消排队、重试或打开工作目录终端。连接中断时远端写入可能已经生效，显示「结果未知」后请先检查仓库，扩展不会自动重放写入。
- 本机内置 Git 已管理的仓库复用原生提交框，其他仓库由 Resources 注册 SCM。原生 Git 自行发起的操作仍使用内置 Git 的设置、凭据和输出通道。
- 本机和目标服务器都需要可用的 Git CLI。远端使用 POSIX shell、base64 和现有 OpenSSH 配置。建议在 Linux 主机安装 setsid，以便取消整个 Git 子进程组。每项 Git 命令独立执行，沿用手动打开的 SSH 会话及权限。

### 账号与授权

从 Git 工具栏的账号按钮或命令面板打开 **Resources Git · 账号与授权**。HTTPS 优先使用本机 Git Credential Manager，也可以输入账号和令牌，保存在 VS Code SecretStorage 中。使用公开地址或服务器已有凭据可选择「执行端 Git 配置」。SSH 方式优先使用本机 SSH Agent，服务器需允许代理转发，本机密钥需要已加载。提交身份使用仓库的 user.name 和 user.email，与网络身份分开管理。

首次使用按服务器、仓库和 Remote 地址确认，支持分别选择推送授权。仅授权可信的主机和仓库。令牌会临时传到执行端，SSH 任务运行期间远端有权访问代理的进程可以请求签名。扩展不会复制私钥，也不会把令牌写入仓库配置。撤销授权会阻止后续使用，若预期已有凭据泄露，还需在托管平台吊销令牌。

### Git 设置

在 VS Code 设置搜索 `personalResources.git`。默认只扫描已配置的目录，深度为 1，忽略 .git、node_modules、.venv。已授权且打开的仓库默认打开时更新，并每 5 分钟 Fetch 一次。支持 `periodic`、`open`、`manual` 三种模式。仓库树右键可覆盖仓库设置。以下是用户设置示例。

```json
{
  "personalResources.git.autoRepositoryDetection": true,
  "personalResources.git.scanRepositories": ["D:/Code"],
  "personalResources.git.scanMaxDepth": 1,
  "personalResources.git.autoFetch": "periodic",
  "personalResources.git.fetchInterval": 5,
  "personalResources.git.stallSeconds": 30,
  "personalResources.git.hostOverrides": {
    "Lab-GPU": { "scanRepositories": ["~/projects"], "autoFetch": "open" }
  },
  "personalResources.git.repositoryOverrides": {
    "Lab-GPU:/home/lab/projects/training": { "autoFetch": "manual" }
  }
}
```

## Monitor

前台默认每秒采样，后台每 5 秒采样。关闭页签后仍可从 Monitor 恢复本次曲线。点击暂停保留数据，点击本机的停止按钮或远程的断开按钮结束会话。重新加载窗口后需再次手动开启。

### Windows 本机与 SSH

- 随扩展提供 Windows x64 采集器，基于 [Argus 0.9.2](https://github.com/Ray-lea/Argus/tree/44461ebd2980238940e4406cdfa9691e69db6ed2) 的 `argus-core` 和 `argus-service` 客户端。基础采集无需安装 Argus。许可证为 [AGPL-3.0-or-later](https://github.com/Ray-lea/Argus/blob/44461ebd2980238940e4406cdfa9691e69db6ed2/LICENSE)，安装目录包含许可证副本 `licenses/Argus-AGPL-3.0.txt` 及对应源码和构建说明 `dist/resources-monitor-source.tar.gz`。
- 远程 Windows 需要 OpenSSH、cmd 或 PowerShell 默认 shell，且允许运行 Windows PowerShell 与用户目录中的程序。首次采样在确认后上传到目标用户的 `%LOCALAPPDATA%\Resources\Monitor\<SHA256>.exe`。内容有变化时再次询问，缓存命中仍会校验。断开后程序退出，文件留作下次使用。停止监控后可删除缓存。扩展不安装服务或驱动。
- CPU 温度和主板风扇依赖**目标电脑**已启用的 Argus 内核传感器、兼容的授权服务（协议 14）、PawnIO 与硬件支持。点击 CPU 信息按钮查看功耗、风扇或缺测原因。GPU 温度和转速按驱动返回值显示。核显以共享内存为主。Windows 的 CUDA 按钮按 NVML 设备编号复制 PowerShell 命令。
- 进程页提供应用分组、进程树和列表。GPU 卡片按适配器筛选活动或仍占用显存的进程。结束单个进程需要确认，采集器使用当前用户权限再次核对 PID 与创建时间。进程数据可能包含命令行，请仅在可信环境使用。

### Linux 本机与 SSH

- 「总览」依次显示 CPU 和内存、存储空间、服务器网络和本机 SSH、GPU 汇总和逐卡详情。存储空间默认显示根挂载点及占用比例最高的其他挂载点，共最多三项。点击可展开全部。灰色段表示系统预留容量。信息按钮可查看资源配额和读写速率。
- 卡片背景显示所选时段的趋势。进度条以 0.5 秒平滑过渡，达到 70% 时显示黄色，达到 90% 时显示红色。启用减少动态效果后直接更新。
- GPU 区域包含汇总和逐卡监控。卡片显示利用率、显存和可核实的用户占用。点击「查看进程」进入「进程」页并按显卡筛选，点击信息图标查看温度和功耗。在汇总区点「复制环境变量」（Copy Env Var）进入选卡模式，点击卡片本身选中或取消。点「复制（数量）」将 `export CUDA_VISIBLE_DEVICES=…` 复制到剪贴板并退出。Esc 或关闭按钮可取消选卡。

- CPU、内存、系统负载、缓存、交换空间、网络、磁盘和 SSH 通道流量。可识别部分 cgroup v2 配额。最近 30 分钟趋势仅保留在当前会话内，可选 1、5、10、30 分钟。
- NVIDIA 显卡需要 nvidia-smi。监控利用率、显存、温度和功耗。宿主机驱动报告但无法在当前 PID 命名空间验证的进程单独显示，不能结束。缺少 ss 时仅 SSH 流量和延迟不可用。
- 进程页支持分组、树形和列表，最多返回 8192 行常规进程，另列驱动 PID。优先保留 CPU、内存、显存和会话相关进程。可附加到可识别的 tmux / screen 会话。结束进程须确认并再次校验启动时间和 /proc 启动计数，只发送 SIGTERM。
- systemd 服务支持状态、启动、停止和重启。编辑当前用户 crontab 后点状态栏写入，查看差异并确认。缺少依赖时显示原因。批量命令只列出已连接服务器，执行前显示目标和命令。

### SSH 隧道

打开底部的 **SSH Tunnels** 面板，或在 Files 的服务器行、Monitor 工具栏点击无线电塔图标。点击状态栏的隧道数可查看全部转发。VS Code 原生 PORTS 继续独立管理自己的端口。

1. 选择服务器并手动连接，点「转发端口」，输入远程端口并按 Enter。默认目标为该服务器的 `127.0.0.1`，齿轮按钮可指定服务器能访问的其他目标。
2. 本地只监听 `127.0.0.1`。自动模式优先使用同号端口，冲突时另选可用端口。指定端口时会给出替代建议，保留你的选择。面板显示实际监听地址，点击可用 HTTP 打开，复制按钮可复制地址。运行中表示 SSH 已建立本地监听，远程应用仍须自行启动。
3. 双击名称可改名，右键或「…」可编辑、重启、查看错误和删除规则。停止保留规则。意外断线后，只在原会话自动恢复时尝试重新使用原端口。主动断开或重启窗口后须手动启动。

历史转发规则继续保存在本机。浏览规则不会连接 SSH。

## 设置

| 设置 | 默认值 | 用途 |
| --- | --- | --- |
| `personalResources.sshConfig` | 空 | 留空沿用系统配置，也可填写用户 SSH 配置文件路径 |
| `personalResources.interval` | 1 | 前台可见监控刷新秒数 |
| `personalResources.backgroundInterval` | 5 | 后台监控刷新秒数 |

## 开发和验证

Monitor 面向 Windows x64、Linux 和 VS Code 桌面版 1.100 及以上版本。开发环境使用 Node.js 24 和 pnpm 11。Windows 构建还需 Rust 1.100.0 MSVC、Visual C++ 构建工具和 Windows SDK。构建脚本只读取同级 Argus 仓库的固定提交，也可以设置 ARGUS_SOURCE 或由脚本获取对应版本。安装 VSIX 后无需开发依赖。

- `start.bat` 安装缺失的项目依赖、构建并启动扩展开发窗口。也可以在构建后按 F5。
- `start.bat check` 执行类型检查、构建和离线测试。`pnpm run test:ui` 在构建后用本机 Chrome 测试 Webview，可用 CHROME_PATH 指定可执行文件。
- `start.bat package` 创建可在 Windows 和 Linux 安装的 VSIX。Linux 开发构建如需包含远程 Windows 采集器，请设置 RESOURCES_NATIVE_DIR 指向 Windows 构建生成的 dist 目录。
- `tests/vscode.cjs` 是 VS Code 扩展宿主测试入口。默认离线运行。显式设置 RESOURCES_TEST_HOST 时才会连接该别名，在远程 /tmp 创建并清理独立测试目录。`node tests/live.cjs <别名>` 执行独立 SFTP 与监控测试。
- `tests/git.test.cjs` 使用临时仓库与两个回环 SSH 服务。Git Bash 用来模拟远端 POSIX shell。运行 `pnpm run test:git-host` 在隔离 VS Code 配置中检查 SCM、账号、活动面板与本地裸仓库。
- `src/git` 与 `webviews/git` 提供 Git 执行、授权和界面。
- `src/core` 管理连接，`src/files` 管理文件系统和传输，`src/monitor` 为适配后的采集器，`webviews` 为 React 界面。开源来源和许可证见 `THIRD-PARTY-NOTICES.md`。
