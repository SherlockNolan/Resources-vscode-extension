# Menu labels

A command label should tell users what the action does and where the result appears. Apply these conventions to context menus, Command Palette entries, and toolbar tooltips in Resources.

## Name the action and destination

- Use the single **Resources** category for all Command Palette entries. Put the action first and name the object in the title, for example **Resources: Clone Git Repository…**. Avoid nested categories and internal layout names.
- Use **Open in** for a command that opens a view or application. Name the destination when the same menu contains multiple ways to open an item.
- Use **Reveal in** to locate an item in a file manager or sidebar. Use the platform's familiar wording for native actions, such as **Reveal in File Explorer** on Windows and **Open in Integrated Terminal** in VS Code.
- Name both steps when a command performs two meaningful actions. **Connect and Reveal Folder** connects to the SSH host and then locates the folder in the tree.
- Use the same destination name wherever an action appears. A shorter label is fine when the surrounding view supplies the destination. For example, **Open in New Tab** and **Open Terminal Here** are clear inside a Files tab.
- Use an ellipsis on new commands that require a choice or more input before acting. For example, the Command Palette offers **Open Git Repository…**, while the context menu for a selected folder or repository offers **Open in Resources Git**.
- Use **Workspace Profile** when the command acts on a saved Resources combination. Keep **Switch Workspace Profile…** and **Manage Workspace Profiles…** aligned across menus, the picker, and related views.

## Established labels

| Action | English | 简体中文 |
| --- | --- | --- |
| Browse a folder in a Resources editor tab | Open in Resources Files | 在 Resources 文件视图中打开 |
| Locate a local item in Windows File Explorer | Reveal in File Explorer | 在文件资源管理器中显示 |
| Locate an item in the Resources tree | Reveal in Resources Sidebar | 在 Resources 侧栏中定位 |
| Open a terminal for the selected directory | Open in Integrated Terminal | 在集成终端中打开 |
| Open a selected folder or repository in the Git editor | Open in Resources Git | 在 Resources Git 中打开 |
| Choose a repository to open from the Command Palette | Open Git Repository… | 打开 Git 仓库… |
| Connect to an SSH host and locate the folder | Connect and Reveal Folder | 连接并定位文件夹 |
| Choose a saved Resources profile | Switch Workspace Profile… | 切换工作区组合… |
| Open the Resources profile manager | Manage Workspace Profiles… | 管理工作区组合… |
| Focus the search box in Files | Search in Current Folder | 在当前文件夹中搜索 |
| Focus the workspace search sidebar | Show Search Sidebar | 显示搜索侧栏 |
| Open a search tab | Open Search in Editor | 在编辑器中打开搜索 |

## Update and verify

- Update both manifest translations for contributed command labels. Keep translations for the same action aligned in the Remote Helper, Quick Pick, and webviews wherever those surfaces offer it. [English manifest](../package.nls.json) · [Simplified Chinese manifest](../package.nls.zh-cn.json) · [Remote Helper labels](../remote-helper/package.nls.json) · [Runtime translations](../src/i18n.zh-cn.json)
- Keep command IDs and shortcuts stable for wording-only changes. When a label distinguishes two entry points, check that each entry point performs the stated action.
- Use the exact displayed English label in the README, Quick Start, and user guides. Use the command category in instructions for the Command Palette, such as **Resources: Open Git Repository…**.
- Check the affected menu and tooltip in English and Simplified Chinese. Update tests that select an action by its visible label. [Build and test Resources](development.md#verify-a-change)
