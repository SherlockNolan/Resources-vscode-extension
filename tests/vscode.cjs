const v = require('vscode')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(predicate, description, timeout = 15000) {
  const start = Date.now()
  while (!(await predicate())) {
    if (Date.now() > start + timeout) throw new Error('Timeout: ' + description)
    await wait(100)
  }
}
exports.run = async function () {
  const host = process.env.RESOURCES_TEST_HOST
  const report = process.env.RESOURCES_TEST_RESULT
  const steps = []
  const log = async (step) => {
    steps.push(step)
    console.log(step)
    if (report) await fs.writeFile(report, JSON.stringify(steps, null, 2))
  }
  const cmd = (name, ...args) => v.commands.executeCommand('personalResources.' + name, ...args)
  try {
    const ext = v.extensions.getExtension('SherlockNolan.resources')
    assert.ok(ext)
    const api = await ext.activate()
    assert.ok(api)
    assert.equal(api.sessions.all.size, 0)
    await log('activated offline, aliases ' + api.sessions.aliases.length)
    await cmd('explorerFiles.focus')
    const local = await api.tree.getChildren(api.tree.groups.local)
    const aliases = await api.tree.getChildren(api.tree.groups.ssh)
    assert.ok(local.length)
    assert.equal(aliases.length, api.sessions.aliases.length)
    assert.equal(api.tree.getTreeItem(api.tree.groups.ssh).iconPath, undefined)
    const offlineHost = {
      kind: 'host',
      label: 'layout-fixture',
      host: 'layout-fixture',
      parent: api.tree.groups.ssh,
    }
    const offlineRow = api.tree.getTreeItem(offlineHost)
    assert.equal(offlineRow.collapsibleState, v.TreeItemCollapsibleState.Collapsed)
    const offlineChildren = await api.tree.getChildren(offlineHost)
    assert.equal(offlineChildren.length, 1)
    assert.deepEqual(api.tree.getTreeItem(offlineChildren[0]).command?.arguments, [offlineHost.host])
    assert.equal(api.tree.getParent(offlineChildren[0]), offlineHost)
    assert.equal(api.sessions.all.size, 0)
    const parent = {
      kind: 'connected',
      host: 'demo',
      loc: { host: 'demo', path: '/home/demo' },
      parent: api.tree.groups.ssh,
    }
    const roots = await api.tree.getChildren(parent)
    assert.deepEqual(
      roots.map((root) => root.label),
      ['/home/demo', '/'],
    )
    assert.ok(roots.every((root) => api.tree.getParent(root) === parent))
    const folder = { kind: 'folder', label: 'data', loc: { host: 'demo', path: '/data' }, parent: roots[1] }
    for (const directory of [...local, ...roots, folder]) {
      const row = api.tree.getTreeItem(directory)
      assert.equal(row.iconPath, undefined)
      assert.equal(row.resourceUri, undefined)
      assert.equal(row.collapsibleState, v.TreeItemCollapsibleState.Collapsed)
    }
    const file = api.tree.getTreeItem({
      kind: 'file',
      label: 'readme.txt',
      loc: { host: 'demo', path: '/data/readme.txt' },
      parent: folder,
    })
    assert.equal(file.iconPath, v.ThemeIcon.File)
    assert.equal(file.resourceUri.scheme, 'resources-ssh')
    const connectedRow = api.tree.getTreeItem({
      ...offlineHost,
      kind: 'connected',
      loc: { host: offlineHost.host, path: '/home/demo' },
    })
    assert.equal(connectedRow.id, offlineRow.id)
    assert.equal(connectedRow.collapsibleState, offlineRow.collapsibleState)
    await log('SSH host disclosure and iconless directory nodes verified')
    await cmd('explore', offlineHost)
    const hostTab = [...api.tabs].find((tab) => tab.folder.host === offlineHost.host)
    assert.ok(hostTab)
    await until(() => hostTab.ready && hostTab.panel.title.endsWith(offlineHost.host), 'offline host browser')
    assert.equal(hostTab.folder.path, '/')
    assert.equal(api.sessions.all.size, 0)
    hostTab.panel.dispose()
    await cmd('monitor', offlineHost)
    const hostMonitor = [...api.boards].find((board) => board.host === offlineHost.host)
    assert.ok(hostMonitor)
    await until(() => hostMonitor.ready, 'offline host Monitor')
    assert.equal(api.sessions.all.size, 0)
    assert.equal(api.sessions.monitor(offlineHost.host), undefined)
    hostMonitor.target.dispose()
    await log('Offline host opens its File Browser and Monitor without connecting')
    await cmd('explore', local[0])
    await until(() => [...api.tabs].some((t) => t.ready), 'files Webview handshake')
    await cmd('monitor')
    await until(() => [...api.boards].some((b) => b.ready), 'monitor Webview handshake')
    await v.commands.executeCommand('workbench.view.extension.personalResources-monitorContainer')
    await until(() => [...api.boards].filter((b) => b.ready).length >= 2, 'monitor sidebar handshake')
    assert.equal(api.sessions.all.size, 0)
    await log('Files tree, editor tab, Monitor sidebar and editor loaded offline')
    assert.equal(api.sessions.monitor(''), undefined)
    assert.equal(api.sessions.monitorList()[0].local, true)
    const localMonitor = await api.sessions.chooseMonitor('')
    assert.equal(localMonitor.monitoring, false)
    localMonitor.startMonitor(1)
    await until(
      () => localMonitor.points.length >= 2 && localMonitor.model?.processes.length,
      'local monitor samples',
      30000,
    )
    assert.ok(localMonitor.model.performance.cpu.coreCount > 0)
    assert.equal(api.sessions.online().length, 0)
    assert.equal(api.sessions.all.size, 0)
    localMonitor.toggle()
    assert.equal(localMonitor.paused, true)
    api.sessions.closeMonitor('')
    assert.equal(api.sessions.monitor(''), undefined)
    assert.equal(localMonitor.disposed, true)
    await log('manual local monitor, live CPU and process data, pause and stop without SSH')
    const tmp = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'resources-pty-'))
    const terminal = v.window.terminals.length
    await cmd('terminal', { kind: 'folder', loc: { host: '', path: tmp } })
    await until(() => v.window.terminals.length > terminal, 'integrated terminal')
    const term = v.window.terminals.find((t) => t.name.includes(path.basename(tmp)))
    assert.ok(term)
    try {
      term.sendText("Set-Content -LiteralPath 'check.txt' -Value 'resources-ok' -Encoding ascii")
      await until(
        async () =>
          await fs.readFile(path.join(tmp, 'check.txt'), 'utf8').then(
            (s) => s.trim() === 'resources-ok',
            () => false,
          ),
        'local PTY I/O',
      )
      await log('node-pty input/output verified')
    } finally {
      term.dispose()
      await fs.unlink(path.join(tmp, 'check.txt')).catch(() => {})
      await fs.rmdir(tmp).catch(() => {})
    }
    if (host) {
      assert.ok(aliases.some((a) => a.host === host))
      await cmd('connect', host)
      const s = api.sessions.get(host)
      assert.equal(api.sessions.all.size, 1)
      assert.ok(s.home.startsWith('/'))
      await cmd('monitor', host)
      await until(() => s.model?.processes.length && s.points.length >= 2, 'remote samples', 30000)
      assert.ok(s.model.processes.some((p) => !p.driverOnly && Number(p.startTicks) > 0))
      assert.ok(s.model.processes.filter((p) => p.driverOnly).every((p) => !p.processKey && !p.startTicks))
      await log(
        'explicit connection, GPU count ' +
          s.model.performance.gpus.length +
          ', driver processes ' +
          s.model.processes.filter((p) => p.driverOnly).length,
      )
      await until(() => s.model.performance.disks.length > 0, 'visible storage data', 25000)
      const { disks, gpus, gpuSummary } = s.model.performance
      assert.ok(disks.every((d) => d.mount && d.availableStr && d.totalStr))
      assert.ok(!gpus.length || gpuSummary.memPairStr)
      await log('storage available on ' + disks.length + ' mount(s), GPU overview calculated')
      const { createHash } = require('node:crypto')
      const authority =
        host
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-')
          .slice(0, 32) +
        '-' +
        createHash('sha256').update(host).digest('hex').slice(0, 12)
      const folder = v.Uri.from({
        scheme: 'resources-ssh',
        authority,
        path: '/tmp/resources-vscode-' + randomUUID(),
      })
      const file = v.Uri.joinPath(folder, '测试 #1.txt')
      await v.workspace.fs.createDirectory(folder)
      try {
        await v.workspace.fs.writeFile(file, Buffer.from('before'))
        const address = [...api.tabs][0].address
        const completion = await address.suggest({ host, path: folder.path }, './测试', false)
        assert.equal(completion.choices[0].path, file.path)
        assert.equal(completion.choices[0].directory, false)
        await log('SFTP path completion verified with Unicode filenames')
        const doc = await v.workspace.openTextDocument(file)
        assert.equal(doc.getText(), 'before')
        const editor = await v.window.showTextDocument(doc, { preview: false })
        assert.ok(await editor.edit((edit) => edit.insert(new v.Position(0, 6), ' after')))
        assert.ok(await doc.save())
        assert.equal(Buffer.from(await v.workspace.fs.readFile(file)).toString(), 'before after')
        await log('VS Code remote document create, edit, save, read')
        await v.commands.executeCommand('workbench.action.closeActiveEditor')
        const renamed = v.Uri.joinPath(folder, '重命名.txt')
        await v.workspace.fs.rename(file, renamed, { overwrite: false })
        assert.equal(Buffer.from(await v.workspace.fs.readFile(renamed)).toString(), 'before after')
        await log('remote rename verified')
        const remoteTermCount = v.window.terminals.length
        await cmd('terminal', { kind: 'folder', loc: { host, path: folder.path } })
        await until(() => v.window.terminals.length > remoteTermCount, 'SSH terminal')
        const sshTerm = v.window.terminals.find((t) => t.name === 'SSH · ' + host)
        assert.ok(sshTerm)
        try {
          const expected = v.Uri.joinPath(folder, 'pty.txt')
          sshTerm.sendText("printf resources-ok > '" + expected.path + "'")
          await until(
            () =>
              v.workspace.fs.readFile(expected).then(
                (buf) => Buffer.from(buf).toString() === 'resources-ok',
                () => false,
              ),
            'remote PTY I/O',
            25000,
          )
          await log('SSH terminal I/O verified')
        } finally {
          sshTerm.dispose()
        }
      } finally {
        await v.workspace.fs.delete(folder, { recursive: true, useTrash: false })
      }
      await cmd('disconnect', host)
      assert.equal(api.sessions.all.size, 0)
      assert.ok(s.disposed)
      await assert.rejects(v.workspace.fs.stat(file))
      assert.equal(api.sessions.all.size, 0)
      await log('disconnected, offline file access did not reconnect')
    }
    await log('success')
  } catch (e) {
    await log(String(e.stack || e))
    throw e
  }
}
