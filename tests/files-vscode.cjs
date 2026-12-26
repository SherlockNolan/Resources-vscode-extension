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
  const command = (id, ...args) => v.commands.executeCommand('personalResources.' + id, ...args)
  try {
    const api = await v.extensions.getExtension('SherlockNolan.resources').activate()
    const { tree, sidebar, sessions } = api
    const tours = () =>
      v.window.tabGroups.all.flatMap((group) =>
        group.tabs.filter(
          (tab) =>
            tab.input instanceof v.TabInputWebview &&
            tab.input.viewType.endsWith('personalResources.quickStart'),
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
    const profiles = tree.profiles
    const conf = v.workspace.getConfiguration('personalResources.files')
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
    await command('addProject', v.Uri.file(nested))
    await command('addProject', v.Uri.file(nested))
    assert.equal(profiles.active.roots.length, 2)
    const initial = await tree.projects.getChildren()
    const transfer = new v.DataTransfer()
    tree.handleDrag([initial[0]], transfer)
    await tree.handleDrop(initial[1], transfer)
    assert.deepEqual(
      profiles.active.roots.map((r) => r.path),
      [nested, root],
    )
    assert.equal(await fs.readFile(file, 'utf8'), '# test')
    await report('Drag reorders workspace shortcuts without moving files')
    await v.window.showTextDocument(v.Uri.file(file), { preview: false })
    const selection = () => sidebar.workspace.selection[0]
    await waitFor(() => selection()?.loc?.path === file, 'reveal nested file')
    let top = selection()
    while (top.parent) top = top.parent
    assert.equal(top.loc.path, nested)
    assert.equal(v.window.activeTextEditor.document.uri.fsPath, file)
    await report('Deep reveal, editor focus, nested roots, deduplication')
    await command('toggleFollow')
    await waitFor(() => !v.workspace.getConfiguration('personalResources.files').get('autoReveal'), 'off')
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
    const selectedFolder = () => browser.navigation.rows().find((r) => r.selected)?.loc.path
    await waitFor(() => selectedFolder() === leaf, 'file browser tree reveal')
    await sleep(320)
    assert.equal(selection()?.loc?.path, other)
    await v.window.showTextDocument(v.Uri.file(file), { viewColumn: v.ViewColumn.Beside, preview: false })
    await waitFor(() => browser.panel.visible && !browser.panel.active, 'browser remains visible in split')
    await v.window.showTextDocument(v.Uri.file(other), { viewColumn: v.ViewColumn.Active, preview: false })
    await waitFor(() => selectedFolder() === root, 'split follows parent in browser tree')
    await v.window.showTextDocument(v.Uri.file(file), { viewColumn: v.ViewColumn.Active, preview: false })
    await waitFor(() => selectedFolder() === leaf, 'split follows editor changes')
    assert.equal(selection()?.loc?.path, other)
    browser.panel.dispose()
    await waitFor(() => selection()?.loc?.path === file, 'outer sidebar resumes when browser closes')
    await report('Paused sync, manual locate, visible Files owns tracking, close resumes outer tree')
    const first = profiles.active.id
    await profiles.update({ order: 'name', prefix: true })
    await profiles.create('Offline')
    const offline = [
      { host: 'a', path: '/home/lab/train' },
      { host: 'b', path: '/home/lab/train' },
    ]
    await sidebar.add(offline)
    const rows = await tree.projects.getChildren()
    assert.equal(rows.length, 2)
    for (const row of rows) {
      assert.equal(tree.getTreeItem(row).collapsibleState, v.TreeItemCollapsibleState.None)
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
        const first = await tree.projects.getChildren(project)
        assert.equal(first.filter((item) => item.kind === 'file').length, 2)
        const more = first.find((item) => item.kind === 'loadDirectory')
        assert.equal(tree.getTreeItem(more).command.command, 'personalResources.directoryAction')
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
    await profiles.select(first)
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
    await v.commands.executeCommand('workbench.action.closeAllEditors')
    await report('success')
  } catch (e) {
    await report(e.stack || String(e))
    throw e
  } finally {
    if (path.dirname(root) === out && path.basename(root).startsWith('files-host-'))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
