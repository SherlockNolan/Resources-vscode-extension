import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const host = '.test-output/dev-host'
const manifests = ['package.json', 'package.nls.json', 'package.nls.zh-cn.json']

function resources(root, dir = 'resources') {
  const files = []
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...resources(root, file))
    else if (entry.isFile()) files.push(file)
  }
  return files
}

// Keep the previous valid manifests while an editor is saving JSON.
export function syncAssets(root = '.') {
  const target = join(root, host)
  const data = manifests.map((name) => {
    const content = readFileSync(join(root, name))
    JSON.parse(content.toString())
    return [name, content]
  })
  const icons = new Set(resources(root))
  mkdirSync(join(target, 'resources'), { recursive: true })
  let changed = false
  function copy(name, content) {
    const dest = join(target, name)
    if (existsSync(dest) && readFileSync(dest).equals(content)) return
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, content)
    changed = true
  }
  for (const name of icons) copy(name, readFileSync(join(root, name)))
  for (const [name, content] of data) copy(name, content)
  for (const name of resources(target)) {
    if (!icons.has(name)) {
      unlinkSync(join(target, name))
      changed = true
    }
  }
  return changed
}

export function watchAssets(watcher, notify, root = '.') {
  let timer
  function schedule(event, path) {
    const name = relative(root, path)
    if (!manifests.includes(name) && !name.startsWith('resources' + sep)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        if (syncAssets(root)) notify()
      } catch (error) {
        console.error('Resources HMR sync failed', error)
      }
    }, 150)
  }
  watcher.on('all', schedule)
  return () => {
    clearTimeout(timer)
    watcher.off('all', schedule)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) syncAssets()
