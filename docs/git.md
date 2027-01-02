# Git repositories

[User guide](README.md) · [Git settings](settings.md#git) · [Troubleshooting](troubleshooting.md#git-and-tunnels)

Git commands run on the computer that holds the working tree. Use a trusted VS Code workspace. For a remote repository, connect to its Linux host first and make sure `git` works in that account's shell.

![The training checkout on lab-gpu with feature/amp selected, a merge in the graph and an inline diff for train.py.](images/git.png)

**Read the selected revision.** The graph places `HEAD` at `c38b228a` on `feature/amp`. The **Changes** tab below the graph lists three files in that commit. The diff for `train.py` shows the forward pass and loss calculation moving inside `torch.autocast`.

The **Changes** count at the top of the left sidebar refers to the current working tree. In this example it contains one uncommitted file. Selecting a different historical commit leaves that edit in place.

## Open a repository

In a Remote-SSH, WSL or Dev Container window with the [helper](getting-started.md#work-in-an-existing-remote-ssh-window), Resources discovers the current working trees and shares commit drafts with the built-in Git provider. If VS Code manages automatic fetch for the repository, Resources skips its own scheduled fetch. Commands started by the built-in Git extension use its own authorization and output.

- **From Files**, open the project folder and select **Open in Resources Git**.
- **From Source Control → Repositories**, open the repository row's **…** menu or right-click it, then choose **Open in Resources Git**. In a Remote-SSH, WSL or Dev Container window, the Remote Helper adds this entry to VS Code's Git repositories. If the list is hidden, enable **Repositories** in the Source Control view menu.
- **From the Command Palette**, run **Resources: Open Git Repository…**. Choose **Local** or a connected server. For a remote repository, enter a path such as `~/training`.

Use **Resources: Clone Git Repository…** for a new checkout, **Resources: Initialize Git Repository…** for an existing folder, or **Resources: Scan Folder for Git Repositories…** to find repositories under a chosen directory. Scanning records entries in **Source Control → Resources Repositories**. Open one to load its status.

Double-click the Git tab to keep it open in VS Code. The **Pin Repository** button beside the repository name controls which repository the page shows. Pinning keeps the tab open and adds a small pin to its Git icon. Choose **Follow Repository Selection** to unlock it. The page stays exactly where it is until you select a repository.

When you select a repository in **Source Control → Repositories**, an active Git page follows in place unless its repository is pinned. If another editor or a pinned repository is active, the selection opens in the editor group's preview slot. Disable `resources.git.autoOpenPreview` to prevent these automatic previews. VS Code's **Enable Preview** setting also applies. In a remote window, selection updates start once the Remote Helper is ready.

Press `Ctrl+Shift+G` to return to Source Control. Select **Switch Workspace Profile…** in **Resources Repositories** to open a saved combination of folders and repositories. Resources scans each folder and one level below it by default. Adding a folder also triggers discovery. Only servers you have connected to are scanned.

Repositories you open while a profile is active are saved with it. After restarting VS Code, select a profile to restore its repositories, or open a single repository from a restored Git tab. **Repositories** shows active source control providers, including a Resources entry when VS Code hides its own Git provider in a window without a folder. **Resources Repositories** keeps recent and starred entries across profiles.

When Resources loads a repository, it first asks VS Code's built-in Git to open it. This includes saved repositories and working trees discovered in the selected profile, even outside the workspace folders. In a Remote-SSH, WSL or Dev Container window, the matching Remote Helper makes this request for repositories on the current host. Other connections stay with Resources. Adding a folder to a profile leaves the VS Code workspace unchanged.

In a trusted remote window, [Auto](getting-started.md#how-auto-works) starts setup when you open a repository if the Remote Helper is missing. You can scan folders and use VS Code's built-in Git when enabled, even if [setup fails](troubleshooting.md#remote-helper-setup). Leave the Resources Git tab open to see the history when the helper connects.

When you connect to an SSH alias from a local window, Git runs on the server and Resources provides the Source Control entry. Opening that repository uses the direct connection without installing a VS Code extension on the server.

When Git takes over, it controls the action below the message box. Depending on the branch and your settings, it can show **Commit**, **Publish Branch** or **Sync Changes**. A window with no folder or workspace open uses Resources, as does a repository that Git cannot open. If Git opens that repository later, Resources transfers the draft to an empty native input and removes its own entry.

For repositories managed by Resources, the Changes view follows `git.showCommitInput`, `git.alwaysShowStagedChangesResourceGroup`, `git.untrackedChanges`, `git.openDiffOnClick`, `git.showInlineOpenFileAction`, `git.countBadge` and `git.decorations.enabled`. Use the check mark in the Changes header or the shortcut shown in the input box to commit. The **…** menu also offers **Commit (Amend)**, **Commit & Push** and **Commit & Sync**.

When VS Code reopens a window, Resources keeps pinned tabs and tabs you kept open by double-clicking. Temporary Git previews close by default. Enable [Restore Preview Tabs](settings.md#tab-restoration) to keep them. Pinning locks the repository. Keeping a tab open still lets it follow repository selections.

While a background Git tab loads, VS Code shows the repository name from when the tab first opened. Older tabs show **Git**. Selecting the tab restores the last repository, including any switch you made in that tab. An offline server waits for you to connect. If the checkout is unavailable, use **Retry**, choose a different repository, or close the tab.

To switch repositories in the current tab, click the repository name to the left of the branch selector. Search by name, host, or path, or choose **Open Repository…** to browse for another checkout. The list includes local repositories and connected servers. Switching leaves other tabs and checked-out branches unchanged.

Drag a divider to resize a pane. Drag it to either edge to collapse that side. Pull the thin strip inward or double-click it to restore the previous size. Double-click an open divider to reset the split. With the divider focused, use the arrow keys to resize, Home or End to collapse a side, and Enter to restore it.

**Working Tree Changes** and **All Commits** stay pinned above the navigation sections. Drag a section title to reorder it or use its **…** menu to move or hide it. Each open section scrolls independently. Drag a horizontal separator or focus it and press the up and down arrows to resize adjacent lists. Double-click a separator to restore the default heights.

Open **Navigation Options** next to **Working Tree Changes** to show hidden sections, switch between a branch tree and a flat list, sort names, or reset the navigation layout. Resources remembers these choices for each repository on each host.

## Filter Git refs

In Settings, search for `resources.git.excludedRefs`. By default, **All Commits** skips Orca checkpoints, including nested sessions and turns. This applies before history search and pagination. A commit remains visible if another included ref or the current HEAD reaches it. Filtering leaves the refs on disk and does not inspect author names or commit messages.

Use full names for individual refs and a trailing `*` for prefixes. For example, to also exclude local scratch branches and their tracking refs, use the following setting.

```json
{
  "resources.git.excludedRefs": [
    "refs/orca/checkpoints/*",
    "refs/heads/scratch/*",
    "refs/remotes/origin/scratch/*"
  ]
}
```

Resources Push targets one branch explicitly, even when the remote has a wildcard push rule. It stops if the local or destination branch matches an exclusion. With tag exclusions, Resources disables automatic tag following for that push. Git sends all ancestors required by the branch. These rules apply only to Resources commands. Terminal commands and VS Code's built-in Git use their own settings.

## Compare revisions

1. Click a branch or worktree to filter history in place. Use `Ctrl+click` (`Cmd+click` on macOS) to combine worktrees, local branches and remote branches. `Shift+click` selects a range of visible entries, skipping collapsed folders. Hold `Ctrl` or `Cmd` with `Shift` to add a range. The graph shows shared commits once. Click a selected worktree again or use **×** on a filter to remove just that entry. Choose **All Commits** to clear the filters. Double-click a local branch to switch to it.
2. Search by commit message, abbreviated SHA, or author, such as `author:Maya`.
3. Select a commit. **Commit** shows its message, author, parents, references and files. **Changes** opens the read-only diff. Choose **Inline** or **Side by Side** and use the arrows to visit changes. The pencil opens the working file in an editor.
4. To compare two commits, select the starting commit and click **Set Comparison Base** in the commit details header, just before the commit ID. In a narrow pane, look for the compare icon. You can also `Ctrl+click` the starting commit. Select the other commit. **Changes** shows the range from the marked base to the selected revision. Click **×** on the base button to return to the parent diff. For a merge, the diff starts with the first parent. Click the left commit ID below the diff to choose another parent.
5. **File Tree** shows the selected revision, including unchanged files. Expand folders on demand and select a file to preview it without checking it out. **View in File Tree** and **View Changes** follow the same file across tabs when available. The comparison base only affects **Changes**.

Right-click a local branch label in the graph and choose **Checkout** followed by the branch name. For a remote branch, choose **Track This Branch**. To inspect an earlier revision in your working directory, right-click its row and choose **Checkout Commit (Detached HEAD)**. Create a branch before making commits you want to keep, or switch back to your original branch when you finish inspecting the revision.

![File Tree at c38b228a shows the complete read-only train.py with the mixed precision block and a View Changes action.](images/git-file-tree.png)

To check whether `loss.backward()` also runs inside the new block, follow **View in File Tree** from the diff. The read-only snapshot shows it one indentation level outside the block. Use **View Changes** to return to the patch.

The inspector opens below history. Choose **… → Commit Details on Right** for a vertical history list with details beside it. This updates `resources.git.commitDetailsPosition` in VS Code Settings. Narrow groups temporarily place details below history. Each layout remembers its divider positions. Use the expand icon on the tab strip to focus on details and the restore icon to return.

The outer ring marks **HEAD**. Hollow circles mark merges. Each branch label follows the color of its line. Branches that point at the same commit share a color. Green `+` counts inserted lines and red `−` counts deleted lines.

Use **File History** to narrow the graph to one path. **Blame** shows which revision last changed each line. **Open Historical Version** opens a snapshot. **Restore This Version** changes the working file, so review any local edits first.

## Follow work across checkouts

Expand **Worktrees** to inspect the checkouts registered in this repository on this host. The check mark identifies the open directory. A file with both staged and unstaged edits counts once. Use **Refresh Worktrees** after making changes in another directory. The scan uses the existing connection and runs without fetching or opening the other repositories.

- **Worktree Branches** shows history reachable from checked-out local branches. **Unmerged Branches** includes all local branches with commits outside the selected base, even without a checkout. Use the dropdown beside this filter to change the base. It defaults to `main` when present and is shared by linked worktrees. The arrows show commits ahead (↑) and behind (↓) that base. This setting is independent of **Set Comparison Base** for individual commits.
- In **All Commits**, each **Working Changes** row names its worktree directory. Select the hollow node with a dashed line to preview conflicts, unstaged and staged edits. Line counts reflect the net tracked text diff against HEAD. For editing, right-click the directory and choose **Open Worktree**.
- Hover a worktree in the sidebar to trace its history while keeping all branch labels visible. Hover a branch to highlight its history. Local branch labels show checkout paths in their tooltips. Right-click the graph header or filter bar and enable **Worktree** to see branches and directories side by side. Resources remembers the columns per repository.
- When combining filters manually, branches contribute committed history and worktrees also include their own uncommitted changes. For example, select `main` and Ctrl-click a second checkout to compare their history and inspect only the second checkout's pending edits. Both filters stay independent even when they point to the same commit.
- Use **+** to check out a free branch or create one at HEAD. Right-click a worktree to open its terminal or merge its committed changes into the current branch. Review the target in the confirmation dialog. **Clean Up Merged Worktree** removes a clean, merged linked checkout after confirmation and keeps its branch. The primary, current and locked directories are protected, as are directories with changes, untracked or ignored files.

## Stage and commit

1. Save your edits. Select **Working Tree Changes**.
2. Under **Unstaged Changes**, use **Stage** to stage a whole file. For a partial change, select the file and choose **Stage Hunks or Lines…** above the diff. Check the hunks or lines in the picker and confirm.
3. Review **Staged Changes**. Use **Unstage** or **Unstage Hunks or Lines…** to take changes out of the next commit while keeping your edits.
4. Enter a message and choose **Commit**, or press `Ctrl+Enter` in the message box. The button is disabled when there is nothing to commit. Without staged files, the VS Code **Git: Enable Smart Commit**, **Git: Suggest Smart Commit** and **Git: Smart Commit Changes** settings control whether to stage changes automatically or ask first.

The **Commit** dropdown offers **Commit (Amend)**, **Commit & Push**, and **Commit & Sync**. Amend can update the last commit on a clean working tree. Push and sync use the selected repository's existing remote and authorization flow.

New text files support line selection. Stage renames, binary files, and file mode changes as a whole. **Discard** removes edits from the working tree. Check the selected lines carefully before confirming.

For a local repository already managed by VS Code's built-in Git extension, Resources reuses the existing Source Control input. Operations started by the built-in Git extension use its own credentials, settings, and output.

## Resolve conflicts and manage branches

Open a conflicted file under **Merge Conflicts** to compare the current and incoming versions. Use **Base ↔ Ours** or **Base ↔ Theirs** to compare either side with the common ancestor. Choose **Edit Merge Result**, save the resolved file, then select **Mark Resolved**. Continue the interrupted operation when all conflicts have been resolved.

Right-click a branch, commit, tag, stash, worktree, or submodule for actions specific to it. **More Git Actions** also lists operations such as cherry-pick, revert, and reset. For **Interactive Rebase…**, select the base immediately before the linear sequence to edit. Review the order and actions before starting. Rebase rewrites the affected commits.

In **Working Tree Changes**, right-click a file to add its staged or unstaged changes to the **Stash** list. In a text diff, select lines and use **Add Lines to Stash List**, or use the archive button to pick hunks and lines. Review the selection in **Stash**, optionally add a message, then choose **Create Stash**. With an empty draft, the review starts with tracked changes selected and untracked files available to select separately. The stash lives on the computer that holds the repository.

## Push and publish

In the Git toolbar, the main button follows the checked-out branch. Choose the adjacent arrow for other destinations and account options.

| Current state | Main action |
| --- | --- |
| No remote | **Publish to GitHub** opens a form. Check the GitHub account, personal or organization owner, repository name, visibility, remote name and branch. Review the target before creating it. New repositories default to private. |
| No upstream | **Publish Branch** pushes the current branch to an existing remote and sets tracking. To choose a different branch name, open **Publish Branch…** from the menu. |
| Tracking a remote branch | **Push** shows the number of outgoing commits when available. An explicit push remote takes priority over the tracked remote. |

**Push to…** lets you choose a one-time destination without changing tracking. **Sync Changes…** pulls fast-forward changes from the upstream before pushing. It stops if the histories diverge. **Force Push with Lease** asks you to review the exact branch and expected remote commit. Fetch and review the changes if the lease is stale.

For GitHub.com, Resources uses the GitHub session in VS Code to create repositories, manage forks and open pull requests. These actions are available for repositories on connected SSH hosts as well as local checkouts. Publishing adds a named remote and pushes commits only. If creation succeeds but push fails, use the existing remote to finish.

- **Push to Fork…** finds a fork under your account or lets you enter an existing fork as `owner/name`. Review any proposed rename of `origin` to `upstream` before accepting. Resources keeps other remotes intact.
- **Fetch Upstream** reads from the configured upstream remote or helps add the parent of a GitHub fork. **Sync Fork…** updates a branch on GitHub and fetches it. Your local working files stay unchanged.
- **Create Pull Request…** uses the published branch on the chosen remote. Review the source and base, enter a title and optional description, then confirm. The pull request opens in your browser.

If authentication fails, use **Switch Account** or sign in again. A write denial on GitHub can lead to **Push to Fork…**. For a non-fast-forward rejection, compare the commits or pull changes before pushing again. Check **Git Activity** before repeating a push whose result is unknown.

## Accounts and access

The SSH login to a computer and the Git credentials for a repository's remote are separate. For example, connecting to `lab-gpu` lets you open a checkout there. Fetching from its `origin` can still require authorization.

1. Open **Resources: Manage Git Accounts and Access**. The list shows accounts you have added. Choose **Add Account** to check local sign-ins and loaded SSH keys, or enter an HTTPS token. Select **Refresh** after setting up an agent or signing in from a terminal.
2. Choose **Select Account** for read access. **Push Access** has a separate grant for network remotes, even when the URL is the same.
3. Review the host, repository path, remote name, URL, and credential source. Choose **Allow and Remember** only for a trusted target.
4. Use **Test Connection** to check read access. Set **Commit Identity** separately if you need to change the author name and email.

Drag accounts to change priority. With the keyboard, focus the grip and press Up or Down. New authorizations prefer the first compatible account. Saved permissions keep their previous selection. Under **Repositories**, use **All Servers** to filter by host or **Open Repository** to add a checkout. The filter also applies to **Saved Permissions**.

On a local checkout, **Auto** uses the system Git credential helpers or SSH configuration for an ordinary push. A saved push grant or an explicit choice to ask every time takes priority. **Push Account…** lets you select a different account. When forwarding credentials to a server, choose a compatible account or **Add Account** and review the target. **Only this time** applies to that task. **Allow and Remember** saves a grant after that push succeeds. **Ask every time** keeps future pushes interactive until you save a choice with **Push Access**. To change a remembered choice, use **Push Access** or revoke it under **Saved Permissions**.

| Credential source | How it works |
| --- | --- |
| GitHub · VS Code | For HTTPS on github.com. VS Code asks for repository access when you link an account. Removing it from Resources leaves your VS Code login intact. |
| Git Credential Manager | Add a local GitHub account by name. Git Credential Manager supplies the HTTPS credential at execution time. |
| **HTTPS Token** | Saves the token in local VS Code SecretStorage. Select the saved account for the repository. |
| Local SSH Agent | Resources forwards the agent per task on its own SSH connections. In a VS Code SSH window, the existing connection must already expose matching agent identities. VS Code controls the lifetime of that forwarding. |
| Host Git configuration | Uses the Git environment on the machine running the command. This also works for public repositories that require no credentials. |

**Auto** uses the target's Git environment for WSL, Docker and current VS Code remote workspaces. Elsewhere it uses local accounts in priority order. Without a matching account, read operations can still use Git Credential Manager or the local SSH agent. You can change the global default, filter the panel to one server to override it, or choose a policy on a repository. **Inherit** clears an override. A saved selection for a particular remote takes priority until revoked. Changing the effective inherited policy, server identity or remote URL requires fresh approval. Background fetch skips targets without a matching read grant.

During an authorized remote operation, processes on the server may have access to a token or be able to request signatures from the forwarded agent. Resources does not copy your private keys. **Saved Permissions → Revoke Access** removes the local approval. Revoke any exposed token at the Git hosting provider as well.

## Follow a Git task

Open **Resources: Show Git Activity**. Filter by host and repository, select a task, and inspect the command, live output, elapsed time, and exit code. You can cancel a running or queued task and retry eligible operations. Output is bounded, and some operations record only a summary.

**User** contains explicitly started operations, including manual refresh and fetch. **Background** includes automatic refresh, scheduled fetch and the history, commit details and diff that the Git view loads. The view labels those entries **View Read**.

**Clear** removes finished activities matching the current server, repository, and All/User/Background filters. Queued, running, and authorization requests stay in the list. Each window keeps the latest 100 finished activities. Older entries expire 10 minutes after they finish, with a hard limit of 350 finished entries. Search Settings for `resources.git.activity` to adjust the [threshold and retention time](settings.md#git).

If a connection drops during a write, **Result unknown** means the command might have completed on the remote host. Reconnect and refresh the repository before deciding whether to retry. Resources does not automatically replay the write.

Closing a Git tab leaves the repository registered. Use **Close Repository** in **Resources Repositories** to stop its background refresh and scheduled fetches. See [automatic fetch settings](settings.md#git) to change the schedule.
