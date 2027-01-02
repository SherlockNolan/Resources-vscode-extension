const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { withSidebar } = require('./git-sidebar.cjs')
const v = require('vscode')

async function wait(check, label) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await pause(100)
  }
  throw Error('Timeout waiting for ' + label)
}

exports.run = async () => {
  const result = path.resolve(__dirname, '../.test-output/git-native-host-results.json')
  const run = path.dirname(v.workspace.workspaceFile.fsPath)
  const root = path.join(run, 'saved')
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
  const local = (path) => ({ host: '', path })
  try {
    // Use only the temporary checkout in the isolated test profile.
    assert.deepEqual(v.workspace.workspaceFolders, [])
    await fs.mkdir(root)
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Resources test')
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'commit.gpgsign', 'false')
    git('commit', '--allow-empty', '-qm', 'base')
    await fs.writeFile(path.join(root, 'sample.txt'), 'first\n')
    git('add', 'sample.txt')

    const {
      tree: { profiles },
      git: app,
    } = await v.extensions.getExtension('SherlockNolan.resources').activate()
    const native = (await v.extensions.getExtension('vscode.git').activate()).getAPI(1)
    await profiles.saveRepositories(profiles.active.id, [local(root)])
    await profiles.select(profiles.active.id)
    await v.commands.executeCommand('workbench.view.scm')
    const repo = () => native.getRepository(v.Uri.file(root))
    await wait(() => repo()?.ui.selected && repo().state.indexChanges.length === 1, 'native Git selection')
    assert.equal(app.scm.controllers.size, 0)
    const message = 'Commit from the native action button'
    app.scm.input([...app.repos.values()][0]).value = message
    assert.equal(repo().inputBox.value, message)

    // The check mark in the header also says Commit. Require the full-width button.
    await withSidebar(async (sidebar) => {
      await sidebar.locator('.monaco-button').filter({ hasText: 'Commit' }).click({ timeout: 10000 })
    })
    await wait(() => repo().state.indexChanges.length === 0, 'commit')
    assert.equal(git('log', '-1', '--format=%s'), message)

    const added = path.join(run, 'added')
    const child = path.join(added, 'child')
    git('init', '-q', '-b', 'main', added)
    git('init', '-q', '-b', 'main', child)
    await profiles.add([local(added)])
    await wait(() => app.repos.size === 3 && native.repositories.length === 3, 'profile discovery')
    for (const dir of [root, added, child])
      assert.equal(native.getRepository(v.Uri.file(dir)).rootUri.path, v.Uri.file(dir).path)
    assert.equal(app.scm.controllers.size, 0)
    assert.deepEqual(v.workspace.workspaceFolders, [])

    const rejected = path.join(run, 'rejected')
    git('init', '-q', '-b', 'main', rejected)
    const api = app.scm.native
    const open = api.openRepository
    let attempts = 0
    let premature
    api.openRepository = async () => {
      attempts++
      // Activation can trigger an SCM update before Git has answered.
      app.scm.refresh()
      premature = app.scm.controllers.size
      return null
    }
    try {
      const fallback = await app.load(local(rejected))
      assert.equal(premature, 0)
      assert.equal(app.scm.controllers.size, 1)
      app.scm.input(fallback).value = 'waiting for Git'
      await app.refresh(fallback)
      assert.equal(attempts, 1)
    } finally {
      api.openRepository = open
    }
    const accepted = await native.openRepository(v.Uri.file(rejected))
    await wait(() => !app.scm.controllers.size, 'native handoff')
    assert.equal(accepted.inputBox.value, 'waiting for Git')
    await fs.writeFile(
      result,
      JSON.stringify(['Native Commit, profile discovery, fallback and draft handoff', 'success']),
    )
  } catch (e) {
    await fs.writeFile(result, JSON.stringify([e.stack || String(e)]))
    throw e
  }
}
