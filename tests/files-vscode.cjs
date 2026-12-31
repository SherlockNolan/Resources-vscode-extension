const v = require('vscode')
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(fn, msg) {
  for (let i = 0; i < 120; i++) {
    if (fn()) return
    await sleep(75)
  }
  throw Error('Timeout: ' + msg)
}
exports.run = async () => {
  const out = path.resolve(__dirname, '../.test-output')
  const log = []
  const report = async (msg) => {
    log.push(msg)
    await fs.writeFile(path.join(out, 'files-host-results.json'), JSON.stringify(log, null, 2))
  }
  const root = await fs.mkdtemp(path.join(out, 'files-host-'))
  const loc = (path) => ({ host: '', path })
  const command = (id, ...args) => v.commands.executeCommand('resources.' + id, ...args)
  try {
    const api = await v.extensions.getExtension('SherlockNolan.resources').activate()
    const { tree, sidebar, sessions } = api
    const tours = () =>
      v.window.tabGroups.all.flatMap((group) =>
        group.tabs.filter(
          (tab) =>
            tab.input instanceof v.TabInputWebview &&
            tab.input.viewType.endsWith('resources.quickStart'),
        ),
      )
    await command('quickStart')
    await waitFor(() => tours().length === 1, 'open Quick Start')
    await command('quickStart')
    assert.equal(tours().length, 1)
    assert.equal(sessions.online().length, 0)
    assert.equal(sessions.monitored().length, 0)
    await v.window.tabGroups.close(tours()[0])
    await waitFor(() => tours().length === 0, 'close Quick Start')
    await report('Quick Start shares one tab and leaves hosts offline')
    await command('searchSidebar')
    await command('searchAll')
    const findPanel = () =>
      v.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .find(
          (t) =>
            t.input instanceof v.TabInputWebview && t.input.viewType.endsWith('resources.searchPage'),
        )
    await waitFor(findPanel, 'open advanced search')
    await v.window.tabGroups.close(findPanel())
    assert.equal(sessions.all.size, 0)
    await report('Search sidebar and full search open without connecting to servers')
    const groups = await tree.getChildren()
    const docker = groups.find((item) => item.kind === 'docker')
    assert.ok(docker)
    const wsl = groups.find((item) => item.kind === 'wsl')
    assert.equal(!!wsl, process.platform === 'win32')
    for (const group of [wsl, docker].filter(Boolean)) {
      const action = tree.getTreeItem((await tree.getChildren(group))[0]).command
      assert.equal(action.command, 'resources.connectEnvironment')
      assert.deepEqual(action.arguments, [group.kind])
    }
    const sample = { kind: 'docker', name: 'test-dev', id: 'a'.repeat(64), context: 'default', owner: '' }
    await sessions.remember(sample)
    await sessions.load()
    const saved = (await tree.getChildren(docker)).find(
      (item) => item.host === 'Docker:local:test-dev:aaaaaaaaaaaa',
    )
    assert.equal(saved.kind, 'host')
    assert.equal((await tree.getChildren(saved))[0].kind, 'connectHost')
    assert.equal(
      (await tree.getChildren(tree.groups.ssh)).some((item) => item.host === saved.host),
      false,
    )
    assert.equal(sessions.all.size, 0)
    await sessions.forget(saved.host)
    assert.ok(!sessions.aliases.includes(saved.host))
    await report('Environment groups, offline reload and forgetting a target never start a session.')
    const profiles = tree.profiles
    const managers = () =>
      v.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .filter(
          (t) =>
            t.input instanceof v.TabInputWebview &&
            t.input.viewType.endsWith('resources.profileManager'),
        )
    await command('manageProfiles')
    await waitFor(() => managers().length === 1, 'open profile manager')
    await command('manageProfiles')
    assert.equal(managers().length, 1)
    assert.equal(profiles.opened, undefined)
    assert.equal(sessions.all.size, 0)
    await v.window.tabGroups.close(managers()[0])
    await report('One profile manager tab, no profile activation or SSH')

    // Exercise the real Quick Pick, including the native selection events emitted when its rows change.
    const { storage } = api
    const originalRoots = storage.roots
    const originalDirectory = storage.directory
    const drive = path.parse(root).root
    const parentFolder = path.join(drive, 'Sample 中文')
    const subfolder = path.join(parentFolder, 'nested')
    const reads = []
    let shown = false
    try {
      storage.roots = async () => {
        shown = true
        return [loc(drive)]
      }
      storage.directory = async function* (folder) {
        reads.push(folder.path)
        const file = folder.path === drive ? parentFolder : subfolder
        yield [{ ...loc(file), name: path.basename(file), directory: true }]
      }
      const result = sidebar.pickFolders('Add Folder')
      await waitFor(() => shown, 'show folder picker')
      await command('completeFolderPath') // Local
      if (process.platform === 'win32') await command('completeFolderPath') // Drive
      for (const folder of [drive, parentFolder]) {
        await waitFor(() => reads.includes(folder), 'load ' + folder)
        await command('nextFolderCandidate')
        await sleep(150)
        await v.commands.executeCommand('workbench.action.quickPickManyToggle')
        await sleep(100)
        if (folder === drive) await command('completeFolderPath')
      }
      await v.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem')
      const selected = await Promise.race([result, sleep(2500).then(() => null)])
      assert.deepEqual(selected, [loc(parentFolder), loc(subfolder)])
      assert.equal(profiles.opened, undefined)
      assert.equal(sessions.all.size, 0)
      await report('Quick Pick keeps native checkboxes across resources:// folders without opening a profile')
    } finally {
      storage.roots = originalRoots
      storage.directory = originalDirectory
    }

    // Exercise the shared registry with offline hosts. No SSH config or network is needed.
    const labels = v.workspace.getConfiguration('resources.tabs')
    assert.equal(labels.get('remoteLabel'), 'smart')
    await command('explore', { kind: 'host', host: 'gpu-a' })
    const remoteFiles = [...api.tabs][0].panel
    assert.equal(remoteFiles.title, '/')
    assert.ok(remoteFiles.iconPath.light.path.endsWith('files-ssh-light.svg'))
    await api.git.open({ host: 'gpu-b', path: '/' })
    const remoteGit = [...api.git.tabs][0].p
    assert.equal(remoteFiles.title, '/ [gpu-a]')
    assert.equal(remoteGit.title, '/ [gpu-b]')
    assert.ok(remoteGit.iconPath.dark.path.endsWith('git-ssh-dark.svg'))
    await labels.update('remoteLabel', 'iconOnly', v.ConfigurationTarget.Global)
    await waitFor(() => remoteFiles.title === '/' && remoteGit.title === '/', 'icon only')
    remoteGit.dispose()
    await labels.update('remoteLabel', 'always', v.ConfigurationTarget.Global)
    await waitFor(() => remoteFiles.title === '/ [gpu-a]', 'always show server')
    await labels.update('remoteLabel', undefined, v.ConfigurationTarget.Global)
    await waitFor(() => remoteFiles.title === '/', 'restore smart')
    remoteFiles.dispose()
    await api.git.open({ host: 'gpu-a', path: '/srv/' + path.basename(root) })
    const gitPanel = [...api.git.tabs][0].p
    await command('explore', v.Uri.file(root))
    const localPanel = [...api.tabs][0].panel
    assert.equal(localPanel.title, path.basename(root))
    assert.equal(gitPanel.title, path.basename(root) + ' [gpu-a]')
    localPanel.dispose()
    assert.equal(gitPanel.title, path.basename(root))
    gitPanel.dispose()
    assert.equal(sessions.all.size, 0)
    await report('Smart Files and Git tab labels, icon variants, live settings and collision cleanup')

    const conf = v.workspace.getConfiguration('resources.files')
    assert.equal(tree.integrated, true)
    await command('explorerWorkspace.focus')
    await waitFor(() => sidebar.workspace.visible, 'workspace view')
    await report('Default Explorer placement')
    const nested = path.join(root, '项目 with space')
    const leaf = path.join(nested, 'one', 'two', 'three', 'four')
    await fs.mkdir(leaf, { recursive: true })
    const file = path.join(leaf, 'main.py')
    await fs.writeFile(file, '# test')
    const other = path.join(root, 'sample.txt')
    await fs.writeFile(other, 'test')
    await command('addProject', v.Uri.file(root))
    const selectedRoot = tree.projectItem(loc(root))
    const child = { kind: 'folder', loc: loc(nested), parent: selectedRoot }
    // A view title action receives the focused item and selection, just like a context action.
    const pick = sidebar.pickProject
    let picks = 0
    try {
      sidebar.pickProject = async () => {
        picks++
      }
      await command('pickProject', selectedRoot, [selectedRoot])
      await command('pickProject', child, [selectedRoot, child])
      await command('addProject')
      assert.equal(picks, 3)
      assert.deepEqual(profiles.active.roots, [loc(root)])
      await command('addProject', child, [selectedRoot, child])
      assert.equal(picks, 3)
    } finally {
      sidebar.pickProject = pick
    }
    await waitFor(() => sidebar.workspace.selection[0]?.loc?.path === nested, 'reveal newly added folder')
    await command('addProject', v.Uri.file(root))
    await waitFor(() => sidebar.workspace.selection[0]?.loc?.path === root, 'reveal duplicate root')
    assert.equal(profiles.active.roots.length, 2)
    await report(
      'Header ignores focus and selection, context adds directly, duplicates reveal the saved root',
    )
    const initial = await tree.projects.getChildren()
    for (const name of ['.gitignore', '.gitattributes', 'temp.log', 'main.js', 'main.ts'])
      await fs.writeFile(path.join(root, name), '')
    await fs.mkdir(path.join(root, '.git'))
    await fs.mkdir(path.join(root, '.vscode'))
    const project = initial.find((item) => item.loc?.path === root)
    const names = async () => (await tree.projects.getChildren(project)).map((item) => item.label)
    const defaultNames = await names()
    for (const name of ['.gitignore', '.gitattributes', '.vscode', 'temp.log'])
      assert.ok(defaultNames.includes(name), name)
    assert.ok(!defaultNames.includes('.git'))
    const gitignore = loc(path.join(root, '.gitignore'))
    assert.equal((await tree.target(gitignore, true, true)).loc.path, gitignore.path)
    const filesConfig = v.workspace.getConfiguration('files')
    await filesConfig.update(
      'exclude',
      {
        '**/*.log': true,
        '**/.git': false,
        '**/*.js': { when: '$(basename).ts' },
      },
      v.ConfigurationTarget.Global,
    )
    const filteredNames = await names()
    assert.ok(filteredNames.includes('.git'))
    assert.ok(!filteredNames.includes('temp.log'))
    assert.ok(!filteredNames.includes('main.js'))
    assert.equal((await tree.target(loc(path.join(root, 'main.js')), true, true)).loc.path, root)
    await tree.toggleHidden()
    assert.ok((await names()).includes('temp.log'))
    await tree.toggleHidden()
    await filesConfig.update('exclude', undefined, v.ConfigurationTarget.Global)
    await report('Explorer shows dotfiles, applies files.exclude, and reveals the same visible paths')
    const transfer = new v.DataTransfer()
    tree.handleDrag([initial[0]], transfer)
    await tree.handleDrop(initial[1], transfer)
    assert.deepEqual(
      profiles.active.roots.map((r) => r.path),
      [nested, root],
    )
    assert.equal(await fs.readFile(file, 'utf8'), '# test')
    await report('Drag reorders workspace shortcuts without moving files')
    const fileRow = tree.getTreeItem(await tree.target(loc(file), true, true))
    assert.equal(fileRow.command.command, 'vscode.open')
    assert.equal(fileRow.command.arguments.length, 1)
    const otherRow = tree.getTreeItem(await tree.target(loc(other), true, true))
    await v.commands.executeCommand(otherRow.command.command, ...otherRow.command.arguments, {
      preview: true,
    })
    const firstPreview = v.window.tabGroups.activeTabGroup.activeTab
    assert.ok(firstPreview.isPreview)
    await v.commands.executeCommand(fileRow.command.command, ...fileRow.command.arguments, { preview: true })
    await waitFor(
      () => !v.window.tabGroups.activeTabGroup.tabs.includes(firstPreview),
      'reuse workspace preview',
    )
    assert.ok(v.window.tabGroups.activeTabGroup.activeTab.isPreview)
    await v.commands.executeCommand('workbench.action.keepEditor')
    await waitFor(() => !v.window.tabGroups.activeTabGroup.activeTab.isPreview, 'keep workspace file')
    await report('Workspace file rows accept native preview and Keep Open')
    const selection = () => sidebar.workspace.selection[0]
    await waitFor(() => selection()?.loc?.path === file, 'reveal nested file')
    let top = selection()
    while (top.parent) top = top.parent
    assert.equal(top.loc.path, nested)
    assert.equal(tree.getTreeItem(top).contextValue, 'project')
    assert.equal(tree.pathText([selection()], true), path.relative(nested, file))
    assert.equal(
      tree.pathText([top, selection()], false),
      [nested, file].join(process.platform === 'win32' ? '\r\n' : '\n'),
    )
    assert.equal(tree.pathText([top], true), '.')
    const nestedAsChild = { ...top, kind: 'folder', parent: project }
    assert.equal(tree.pathText([nestedAsChild], true), path.basename(nested))
    assert.equal(v.window.activeTextEditor.document.uri.fsPath, file)
    await report('Deep reveal, editor focus, nested roots, deduplication')
    await command('toggleFollow')
    await waitFor(() => !v.workspace.getConfiguration('resources.files').get('autoReveal'), 'off')
    await sleep(300)
    await v.window.showTextDocument(v.Uri.file(other), { preview: false })
    await sleep(450)
    assert.notEqual(selection()?.loc?.path, other)
    await command('locateFile')
    await waitFor(() => selection()?.loc?.path === other, 'explicit reveal')
    await command('toggleFollow')
    await sleep(260)
    await command('explore', { kind: 'folder', loc: loc(leaf) })
    await waitFor(() => profiles.recent[0]?.path === leaf, 'first successful listing recorded')
    const browser = [...api.tabs][0]
    assert.equal(browser.panel.title, path.basename(leaf))
    const selectedFolder = () => browser.navigation.rows().find((r) => r.selected)?.loc.path
    await waitFor(() => selectedFolder() === leaf, 'file browser tree reveal')
    await sleep(320)
    assert.equal(selection()?.loc?.path, other)
    const split = await v.window.showTextDocument(v.Uri.file(file), {
      viewColumn: v.ViewColumn.Beside,
      preview: false,
    })
    // Focus can briefly return to the Files group as VS Code restores the split.
    // Target the second group explicitly so opening a file cannot hide the tree under test.
    const viewColumn = split.viewColumn
    assert.ok(viewColumn && viewColumn !== browser.panel.viewColumn)
    const splitVisible = () =>
      browser.panel.visible && !browser.panel.active && v.window.activeTextEditor?.viewColumn === viewColumn
    await waitFor(splitVisible, 'browser remains visible in split')
    await v.window.showTextDocument(v.Uri.file(other), { viewColumn, preview: false })
    await waitFor(() => splitVisible() && selectedFolder() === root, 'split follows parent in browser tree')
    await v.window.showTextDocument(v.Uri.file(file), { viewColumn, preview: false })
    await waitFor(() => splitVisible() && selectedFolder() === leaf, 'split follows editor changes')
    assert.equal(selection()?.loc?.path, other)
    browser.panel.dispose()
    await waitFor(() => selection()?.loc?.path === file, 'outer sidebar resumes when browser closes')
    await report('Paused sync, manual locate, visible Files owns tracking, close resumes outer tree')
    await command('findInFolder', nestedAsChild)
    const searchTab = [...api.tabs][0]
    assert.equal(searchTab.folder.path, nested)
    await waitFor(() => searchTab.ready, 'profile-only folder opens Files search')
    searchTab.panel.dispose()
    await report('Relative paths follow the clicked root and folder search targets the clicked folder')
    const first = profiles.active.id
    await profiles.update({ order: 'name', prefix: true })
    await profiles.create('Offline')
    const offline = [
      { host: 'a', path: '/home/lab/train' },
      { host: 'b', path: '/home/lab/train' },
    ]
    const show = sidebar.show
    let stale
    try {
      sidebar.show = async function (view, node, expand) {
        if (!stale) {
          stale = node
          throw Error('Stale tree handle after profile switch')
        }
        assert.notEqual(node, stale)
        assert.equal(node.profile, profiles.opened.id)
        return show.call(this, view, node, expand)
      }
      await sidebar.add(offline)
      await waitFor(() => selection()?.loc?.host === 'a', 'retry reveal after profile switch')
    } finally {
      sidebar.show = show
    }
    await report('Refresh resolves a fresh tree item after a stale reveal')
    const rows = await tree.projects.getChildren()
    assert.equal(rows.length, 2)
    for (const row of rows) {
      assert.equal(tree.getTreeItem(row).contextValue, 'projectOffline')
      assert.equal(tree.getTreeItem(row).collapsibleState, v.TreeItemCollapsibleState.None)
      await command('findInFolder', row)
      assert.equal(api.tabs.size, 0)
      assert.deepEqual(await tree.getChildren(row), [])
    }
    await profiles.update({ grouped: true })
    const headers = await tree.projects.getChildren()
    assert.deepEqual(
      headers.map((x) => x.host),
      ['a', 'b'],
    )
    assert.equal(sessions.all.size, 0)
    // Simulate only the remote directory listing. No system SSH aliases are contacted.
    const directory = api.storage.directory.bind(api.storage)
    try {
      for (const host of ['a', 'b']) sessions.all.set(host, { host, online: true, home: '/home/lab' })
      await conf.update('directoryPageSize', 2, v.ConfigurationTarget.Global)
      api.storage.directory = async function* (folder, signal) {
        if (!folder.host) return yield* directory(folder, signal)
        yield ['train.py', 'config.json', 'last.txt'].map((name) => ({
          ...folder,
          path: folder.path + '/' + name,
          name,
          directory: false,
        }))
      }
      tree.refresh()
      for (const host of ['b', 'a']) {
        await sidebar.reveal({ loc: { host, path: '/home/lab/train/train.py' }, file: true }, true)
        await waitFor(
          () => selection()?.loc?.host === host && selection()?.kind === 'file',
          'grouped remote target',
        )
        assert.equal(selection().parent.parent.host, host)
        const project = selection().parent
        assert.equal(tree.getTreeItem(project).contextValue, 'projectRemote')
        assert.equal(tree.getTreeItem(selection()).contextValue, 'fileRemote')
        assert.equal(tree.pathText([selection()], true), 'train.py')
        const first = await tree.projects.getChildren(project)
        assert.equal(first.filter((item) => item.kind === 'file').length, 2)
        const more = first.find((item) => item.kind === 'loadDirectory')
        assert.equal(tree.getTreeItem(more).command.command, 'resources.directoryAction')
        await command('directoryAction', more)
        const all = await tree.projects.getChildren(project)
        assert.equal(all.length, 3)
        assert.ok(all.some((item) => item.label === 'last.txt'))
      }
    } finally {
      sessions.all.clear()
      api.storage.directory = directory
      await conf.update('directoryPageSize', undefined, v.ConfigurationTarget.Global)
    }
    await report('Same path on two simulated servers selected and paged independently')
    assert.equal(sessions.monitor(''), undefined, 'editing a profile leaves the local monitor idle')
    await profiles.select(first)
    await waitFor(() => sessions.monitor('')?.model?.performance.cpu.coreCount > 0, 'profile starts live local sampling')
    const monitor = sessions.monitor('')
    assert.equal(monitor.monitorSource, 'profile')
    assert.equal(sessions.all.size, 0)
    monitor.toggle()
    assert.equal(monitor.paused, true)
    sessions.closeMonitor('')
    tree.refresh()
    await sleep(150)
    assert.equal(sessions.monitor(''), undefined)
    assert.equal(await fs.readFile(file, 'utf8'), '# test')
    await report('Explicit profile open samples local CPU. Manual stop survives refresh without closing Files.')
    tree.refresh()
    assert.equal(profiles.active.order, 'name')
    assert.equal(profiles.active.prefix, true)
    await report('Profile isolation and offline host groups')
    await conf.update('integrateInExplorer', false, v.ConfigurationTarget.Global)
    await waitFor(() => !tree.integrated, 'standalone setting')
    await command('workspace.focus')
    await waitFor(() => sidebar.workspace.visible, 'standalone workspace visible')
    await waitFor(() => selection()?.loc?.path === file, 'standalone selection')
    await command('removeProject', { kind: 'project', loc: loc(nested) })
    assert.equal(profiles.active.roots.length, 1)
    assert.equal(await fs.readFile(file, 'utf8'), '# test')
    await tree.pin(loc(nested), true)
    await command('removeProject', { kind: 'project', loc: loc(root) })
    await command('files.focus')
    await command('locateFile', v.Uri.file(file))
    await waitFor(() => sidebar.files.selection[0]?.loc?.path === file, 'reveal via favorite in Locations')
    assert.equal(sidebar.files.selection[0].branch.startsWith('pin/'), true)
    await report('Locations fallback prefers matching favorite')
    await command('addProject', v.Uri.file(root))
    await conf.update('integrateInExplorer', true, v.ConfigurationTarget.Global)
    await waitFor(() => tree.integrated, 'integrate again')
    await command('explorerWorkspace.focus')
    await waitFor(() => sidebar.workspace.visible, 'back in Explorer')
    assert.equal(sessions.all.size, 0)
    await report('Live layout toggle without losing projects or starting SSH')
    await command('locateFile', v.Uri.file(other))
    const view = sidebar.workspace
    await waitFor(() => view.ready && view.selection[0]?.loc?.path === other, 'files webview ready')
    const finish = (name, token = view.editing.token) => view.receive({ type: 'finish', name, token })
    const context = () => ({ webview: view.id, resourcesRow: view.selected[0] })
    await command('workspaceNewFolder')
    assert.equal(view.editing.target.item.loc.path, root)
    await finish('新目录')
    const created = path.join(root, '新目录')
    await waitFor(() => view.selection[0]?.loc?.path === created, 'select new folder')
    await command('newFile', context())
    const token = view.editing.token
    await finish('../outside.txt')
    assert.equal(view.editing.token, token)
    await finish('lib/entry.ts')
    const entry = path.join(created, 'lib', 'entry.ts')
    await waitFor(() => view.selection[0]?.loc?.path === entry, 'select nested new file')
    assert.equal(await fs.readFile(entry, 'utf8'), '')
    await waitFor(() => v.window.activeTextEditor?.document.uri.fsPath === entry, 'open created file')
    await command('rename', context())
    assert.equal(view.editing.target.item.label, 'entry.ts')
    await finish('renamed.ts', token)
    assert.equal(view.editing.action, 'rename')
    await finish('renamed.ts')
    const renamed = path.join(created, 'lib', 'renamed.ts')
    await waitFor(() => view.selection[0]?.loc?.path === renamed, 'selection after rename')
    assert.equal(await fs.readFile(renamed, 'utf8'), '')
    await assert.rejects(fs.stat(entry), { code: 'ENOENT' })
    await command('newFile', context())
    await finish('renamed.ts')
    assert.equal(view.editing.action, 'newFile')
    await finish(undefined)
    assert.ok(!view.editing)
    assert.equal(await fs.readFile(other, 'utf8'), 'test')
    await report(
      'Sidebar context and header create, validate, cancel and rename inline with nested selection',
    )
    await v.commands.executeCommand('workbench.action.closeAllEditors')
    require('node:child_process').execFileSync('git', ['init', '-q', created], { windowsHide: true })
    await profiles.add([loc(created)])
    await profiles.trackRepository(loc(created), true)
    const repo = await api.git.load(loc(created))
    const draftText = 'Preserve my draft'
    api.git.scm.input(repo).value = draftText
    tree.refresh()
    await view.reveal(tree.projectItem(loc(created)), { expand: true, select: true, focus: false })
    await waitFor(() => selection()?.kind === 'project' && selection().loc.path === created, 'new project')
    await command('renameDisplayName', context())
    assert.equal(view.editDescriptor().alias, true)
    await finish('My package')
    await waitFor(() => selection()?.label === 'My package', 'alias applied')
    await command('resetDisplayName', context())
    await waitFor(() => selection()?.label === '新目录', 'alias reset')
    await v.window.showTextDocument(v.Uri.file(renamed), { preview: false })
    await view.reveal(tree.projectItem(loc(created)), { expand: true, select: true, focus: false })
    await command('rename', context())
    assert.equal(view.editDescriptor().directory, true)
    await finish('sample.txt')
    assert.equal(view.editing.action, 'rename')
    await finish('moved-project')
    const moved = path.join(root, 'moved-project')
    await waitFor(() => selection()?.loc?.path === moved, 'renamed workspace root')
    await assert.rejects(fs.stat(created), { code: 'ENOENT' })
    await waitFor(
      () => v.window.activeTextEditor?.document.uri.fsPath === path.join(moved, 'lib', 'renamed.ts'),
      'open editor follows renamed root',
    )
    await v.commands.executeCommand('workbench.action.closeAllEditors')
    assert.ok(profiles.repositories(profiles.active.id).some((r) => !path.relative(r.path, moved)))
    const movedRepo = [...api.git.repos.values()].find((r) => !path.relative(r.loc.path, moved))
    assert.ok(movedRepo, JSON.stringify([...api.git.repos.values()].map((r) => r.loc)))
    assert.equal(api.git.scm.input(movedRepo).value, draftText)
    assert.ok(!api.git.repos.has(repo.key))
    api.git.close(movedRepo.loc)
    await report('Workspace root label, reset, rename conflict and editor relocation')
    await report('success')
  } catch (e) {
    await report(e.stack || String(e))
    throw e
  } finally {
    if (path.dirname(root) === out && path.basename(root).startsWith('files-host-'))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
