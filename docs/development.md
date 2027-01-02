# Build and test Resources

[User guide](README.md) · [Core design](design.md) · [Install a VSIX](getting-started.md#install-and-try-a-local-folder) · [Menu labels](menu-labels.md) · [Webview UI guidelines](ui-guidelines.md)

These steps are for a source checkout. A packaged installation already includes the extension, webviews, and Windows collector.

## Where a behavior belongs

Use the [resource model](design.md#environments-and-profiles) to decide what owns a change. Paths below are relative to the source checkout.

| Question | Start in | Regression check |
| --- | --- | --- |
| Which resources belong to a profile, and who may connect or monitor them? | `src/core/resources.ts`, `src/files/profiles.ts`, `src/core/profileRuntime.ts` | `tests/resource-manager.test.cjs`, `tests/profiles.test.cjs` |
| How does a picker address become an editor URI? | `src/files/workspacePaths.ts` for `workspacePath` and `parseWorkspacePath`, `src/files/provider.ts` for `uri` and `RemoteFiles.locate`, `src/remote/client.ts` for the current workspace | `tests/folder-picker.test.cjs`, `tests/remote-vscode.cjs` |
| How do two locations compare? | `Location` in `src/types.ts`, `locationId` in `src/files/profiles.ts`, `paths` and `contains` in `src/files/storage.ts`, `repoKey` in `src/git/repository.ts` | Same path on different hosts, nested roots, workspace aliases and Windows drive-letter case |
| Which tree follows an editor? Where does a file action run? | `src/files/sidebar.ts`, `src/files/explorerView.ts`, `src/files/actions.ts`, `src/files/transfers.ts` | `tests/explorer-ui.cjs`, `tests/files-vscode.cjs`, `tests/find-transfer.test.cjs` |
| Which roots and cached paths may a search use? | `src/files/searchViews.ts`, `src/files/search.ts`, `src/files/indexCache.ts` | `tests/search.test.cjs`, `tests/find-transfer.test.cjs` |
| Who owns SCM changes, previews, pinning and tab restoration? | `src/git/scm.ts`, `src/git/index.ts`, `src/git/preview.ts`, `src/core/tabRestore.ts` | `tests/git-vscode.cjs`, `tests/tab-restore.test.cjs` |
| Can sampling stop independently of a connection? | `src/core/connections.ts`, `src/core/profileRuntime.ts`, `src/monitor/services/collection-policy.js` | `tests/resource-manager.test.cjs`, `tests/sessions.test.cjs` |
| Which session owns a terminal or port forward? | `src/operations.ts`, `src/tunnels/manager.ts`, `src/tunnels/forward.ts` | `tests/tunnels.test.cjs`, two targets with the same remote port |

Keep shared decisions in the extension host. A webview can display a location, but its shortened label cannot identify the target of a command. When changing shared behavior, update [the design guide](design.md) and the affected user guide together. See [Verify a change](#verify-a-change) for the test commands.

## Build and launch

Use VS Code desktop 1.100 or later, Node.js 24, pnpm 11, and Git. On Windows x64, install the Rust 1.100.0 MSVC toolchain, Visual C++ Build Tools, and the Windows SDK for a native build. See [Windows collector builds](#windows-collector-builds) if you already have the native artifacts.

From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
```

The build includes `dist/resources-remote.vsix` so you can test automatic Remote Helper installation from the development host. Rebuild and restart `pnpm dev` after changing the helper to refresh the bundled VSIX.

Open the checkout in VS Code. Press `F5` with the **Resources** launch configuration to start an Extension Development Host. Open **Explorer → Resources Locations → Local** to try the file browser without a server. After changing source files, rebuild and reload the development window.

On Windows, `start.bat` installs missing dependencies, builds the extension, and launches a development window using the `code` CLI. Use `start.bat check` for type checking, a build, and the automated tests.

Both launch configurations, `pnpm dev` and `start.bat` open `.vscode/Resources.code-workspace`. This empty workspace lets VS Code display the built-in Git provider without opening the extension checkout as a project.

## Live development

In Orca, use the [Resources Quick Commands](orca.md) to build, type-check or launch either preview from the selected worktree. The guide also covers saving and verifying the four project commands through Orca's local runtime.

Run these commands from a checkout with dependencies installed. Both servers listen on `127.0.0.1` and print the selected port. Pass `--no-open` to start the server without opening a window.

| Command | Where to use it |
|---|---|
| `pnpm dev:ui` | Open the browser preview. Pick Git, Files, Monitor, SSH Tunnels, Git Accounts, Git Activity, Profiles, Search, or the Search and Monitor sidebars. |
| `pnpm dev` | Open an Extension Development Host. Use **Resources: Open Git Repository…** to test a checkout or open a Resources view. This window can act on **real** repositories, connections and credentials. |
| `pnpm run test:dev` | Check the preview scenes and verify CSS updates and React state preservation in Chrome. Set `CHROME_PATH` if necessary. |

**Browser preview.** Choose a scene, a light, dark or high contrast theme, English or Simplified Chinese, and a preview width. The URL remembers these choices. The refresh button resets the current scene. The frame renders the actual Webview components and Monaco Diff with sample data from `tests/fixtures`. The footer identifies simulated actions. This mode has no extension host, SSH sessions or Git commands. Use the development host to verify real VS Code colors, menus, editor tabs and Git operations.

**Debugging.** Select **Resources (HMR)** in Run and Debug and press `F5` to start the development server and attach the debugger with source maps. Use **Developer: Toggle Developer Tools** in the new window for Webview inspection. Stop the background task **Resources: Start HMR** with **Tasks: Terminate Task** when finished. The original **Resources** configuration still loads the normal build.

- Edit `webviews/` to see CSS and compatible React component updates immediately. A change to component exports or hooks can reset the view. The standalone Monaco bundle triggers a full reload.
- Saving extension TypeScript recompiles the host. Changes to the extension manifest, menu translations and icons sync into the development host automatically. Click **Reload Window** in the development window when prompted to apply host or contribution changes. Each **Resources (HMR)** launch checks the copied files again, even when the background server is already running. Run `pnpm run build` first after changing native or session helpers.
- The host uses `.test-output/dev-host` and builds supporting assets on first launch if missing. The browser preview only needs JavaScript dependencies. Stop either terminal command with Ctrl+C. The release build loads its own local assets without the preview server.

## Windows collector builds

On Windows, `native/prepare.mjs` extracts the pinned Argus v0.9.2 revision and applies the Resources patch to the extracted copy. It looks for an Argus Git checkout in `ARGUS_SOURCE` or alongside the project. If neither is available, it fetches the upstream release. An existing checkout must contain the pinned commit. The build leaves that checkout unchanged.

Linux development builds can omit the Windows collector. To test Windows monitoring or create a complete VSIX from Linux, set `RESOURCES_NATIVE_DIR` to a separate directory containing **both** matching artifacts from a Windows build. You can use the same option on Windows to reuse a previous build.

- `resources-monitor.exe`
- `resources-monitor-source.tar.gz`

The collector's archive includes the matching binary's digest, patched Argus sources, and vendored Rust dependencies. Extract it into an empty directory on Windows and run `cargo +1.100.0 --config .cargo/vendor.toml build --locked --offline --release` there to rebuild the standalone collector without VS Code. See [source access](monitor.md#get-the-windows-collector-source) for the smaller export available from the executable.

For example, in a Linux shell with both files in `/mnt/builds/resources/dist`, run

```sh
export RESOURCES_NATIVE_DIR=/mnt/builds/resources/dist
pnpm run build
```

## Verify a change

Run these checks from the project root after building.

| Command | Coverage |
| --- | --- |
| `pnpm run check` | TypeScript type checking |
| `pnpm test` | File operations, monitoring, profiles, Git, and SSH behavior. The suite uses temporary repositories and loopback SSH servers. On Windows, install Git Bash for the POSIX shell fixtures. |
| `pnpm run test:ui` | Files, Monitor, Git, and tunnel webviews in Chrome. Set `CHROME_PATH` to the browser executable if needed. |
| `node tests/webviews.cjs --english` | Files and Monitor with English labels |
| `pnpm run test:files-host` | Files inside an isolated VS Code instance on Windows |
| `pnpm run test:git-host` | Git Source Control, accounts and activity in isolated windows on Windows. Covers the folderless fallback and clicks the native Commit button in a temporary repository. |
| `pnpm run test:remote-host` | Run the UI and helper bundles with a simulated Remote-SSH folder inside an isolated VS Code instance. Uses a temporary Git repository, real VS Code commands, and the Windows collector. |

The Windows host tests use PowerShell 7 and `code.cmd` on `PATH`. The separate `tests/vscode.cjs` extension-host suite stays offline unless you set `RESOURCES_TEST_HOST`.

**Live tests write to the selected Linux host.** Use a disposable test account. Run `node tests/live.cjs <ssh-alias>` only when you want a real SFTP and monitoring test. Replace the placeholder with one configured alias. Both live test paths create temporary directories under `/tmp` and attempt to clean them up afterward.

## Package a VSIX

Run `pnpm run package` or, on Windows, `start.bat package`. Both VSIX files go to `artifacts/vsix/<version>/`, using the version in `package.json`. Install `SherlockNolan.resources-<version>.vsix`. It includes the Remote Helper, English guides and screenshots. Keep release packages outside `dist/`, which the build cleans. Packaging requires both Windows artifacts.

The extension's **Details** page uses the full root README. During packaging, VSCE rewrites relative image and document links to GitHub URLs on `main`. Before uploading, check that the images and linked guides are public on that branch. For offline reading, **Resources: Open Quick Start** opens the illustrated guide bundled in `docs/`.

Install the VSIX in an isolated VS Code profile and verify the affected views before distributing it. Keep generated output, test profiles, and packages out of source control.

## GitHub Releases

**Preview a release.** In GitHub, open **Actions → Release → Run workflow**. Select the branch and download the **resources-vsix** artifact after the run succeeds. The artifact includes the verified VSIX, its checksum, and the generated `notes.md`.

**Publish a stable version.** Set the same new `X.Y.Z` in `package.json` and `remote-helper/package.json`. Move the release notes from **Unreleased** to a new `## X.Y.Z` heading in `CHANGELOG.md` and update the README badge. Commit and merge the release changes. From a clean, up-to-date `main`, check the target commit and push just its new tag.

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
git log -1 --oneline
git tag -a "v$version" -m "Resources $version"
git push origin "refs/tags/v$version"
```

The tag push starts the Windows build, checks the manifests, runs the tests, and verifies a fresh VSIX installation. The workflow generates release notes from the previous published stable version in the tagged commit's history through the new version. It includes the corresponding `CHANGELOG.md` sections, commit links for the same range, and a link to the full comparison. A release can still describe its changes from Git history when a version-specific changelog section is absent.

The publish job creates the GitHub Release with those notes, the main VSIX, and `SHA256SUMS`. After a transient failure, rerun the failed jobs for the original tag.

For a local packaging check on Windows, run `./scripts/verify-release.ps1` in PowerShell 7 after `pnpm run package`. It writes the verified main package and checksum to `.test-output/release/`.

**Visual Studio Marketplace.** Before pushing the first release tag, open [publisher management](https://marketplace.visualstudio.com/manage/publishers/), select `SherlockNolan`, then choose **Trusted Publishing → Create**. Use the following [Trusted Publishing policy](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing).

| Field | Value |
| --- | --- |
| Policy name | Resources release |
| Repository owner | `SherlockNolan` |
| Repository | `Resources-vscode-extension` |
| Workflow | `release.yml` |
| Environment | Leave blank |

After the GitHub Release succeeds, the Marketplace job checks the same VSIX against `SHA256SUMS` and publishes [SherlockNolan.resources](https://marketplace.visualstudio.com/items?itemName=SherlockNolan.resources) using `vsce publish --oidc`. Only this job has `id-token: write` permission. No PAT or local login is required. The main package includes the Remote Helper. A version already on Marketplace is skipped. If authentication fails, check the policy against the workflow filename and repository, then rerun only the failed job. The GitHub Release remains available.

## Source layout

| Directory | Responsibility |
| --- | --- |
| `src/core/` | OpenSSH sessions, SFTP, and Windows collector orchestration |
| `src/files/` | File providers, workspace profiles, navigation, and transfers |
| `src/monitor/` | Linux collection and monitoring data |
| `src/git/` | Repository discovery, command execution, credentials, and Source Control integration |
| `webviews/` | React views, including the Git interface under `webviews/git/` |
| `native/` | Windows collector and Argus preparation |
| `scripts/` and `tests/` | Build scripts, packaging, test fixtures, and integration tests |
