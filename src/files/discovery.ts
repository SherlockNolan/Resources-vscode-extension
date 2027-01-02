import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { Minimatch } from 'minimatch'
import { tr } from '../i18n'
import { windowsPath } from '../core/platform'
import type { Location, Entry } from '../types'
import { basename, contains, paths, type Storage } from './storage'
import { compileSearch, localMatcher } from './search'
import { locationId } from './profiles'
import { everything } from './desktop'
import { onWindows } from './hostOps'
import { estimate, indexId, PathCache, type IndexData, type Budget } from './indexCache'

import type { Query } from './query'
export type Sink = {
  accept?: (loc: Location) => boolean
  push: (rows: Entry[]) => void
  partial: (reason: string) => void
  large?: (dir: Location, count: number) => Promise<boolean>
  excluded?: (dir: Location) => boolean
}
const run = promisify(execFile)
const normalize = (s: string) => (path.sep === '\\' ? s.replaceAll('\\', '/') : s)
const split = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
const globs = (s: string) =>
  split(s).map(
    (x) =>
      new Minimatch(x, {
        dot: true,
        matchBase: true,
        nobrace: true,
        noext: true,
        nocase: process.platform === 'win32',
      }),
  )
const reject = (name: string) =>
  name === '.git' ||
  name === '.resources-backups' ||
  (name.startsWith('.resources-') && name.endsWith('.part'))
const wait = () => new Promise<void>((resolve) => setImmediate(resolve))
function criteria(q: Query) {
  const matcher = localMatcher(compileSearch(q.name, q), q.regex)
  const yes = globs(q.include),
    no = globs(q.exclude),
    extensions = split(q.extension).map((x) => x.replace(/^\*?\.?/, '').toLowerCase())
  const bound = (s: string) => (s ? Number(s) * 1e3 : undefined)
  const min = bound(q.minimum),
    max = bound(q.maximum),
    from = Date.parse(q.after),
    until = Date.parse(q.before) + 86400000
  if ((min !== undefined && max !== undefined && min > max) || from >= until)
    throw Error(tr('Check the size and date ranges'))
  return {
    metadata: !!(q.minimum || q.maximum || q.after || q.before),
    accept: (e: Entry) =>
      !(
        (min !== undefined && e.size < min) ||
        (max !== undefined && e.size > max) ||
        e.mtime < from ||
        e.mtime >= until
      ),
    names: (items: string[]) => {
      const matches = matcher.names(items.map((x) => path.posix.basename(x)))
      return items.filter((x, i) => {
        const f = x.replace(/\/$/, '')
        if (!matches[i] || f.split('/').some((n) => reject(n) || (!q.hidden && n.startsWith('.'))))
          return false
        if (x.endsWith('/') ? q.kind === 'file' || q.content : q.kind === 'folder') return false
        if (extensions.length && !extensions.includes(path.posix.extname(f).slice(1).toLowerCase()))
          return false
        return (!yes.length || yes.some((g) => g.match(f))) && !no.some((g) => g.match(f))
      })
    },
  }
}

async function matchByReading(fs: Storage, files: Entry[], q: Query, signal: AbortSignal, limit: number) {
  const matcher = localMatcher(compileSearch(q.text, q), q.regex)
  const out: Entry[] = []
  for (const file of files) {
    signal.throwIfAborted()
    if (out.length >= limit) break
    const data = await fs.read(file, 8388608)
    if (data.includes(0)) continue
    const lines = data.toString().split(/\r?\n/)
    for (let i = 0; i < lines.length && out.length < limit; i += 256) {
      matcher.names(lines.slice(i, i + 256)).forEach((ok, j) => {
        if (ok && out.length < limit)
          out.push({ ...file, line: i + j + 1, excerpt: lines[i + j].slice(0, 512) })
      })
    }
  }
  return out
}

// rg and grep receive separate argv values. Only match lines cross the SSH channel.
async function matches(
  fs: Storage,
  rg: string,
  files: Entry[],
  q: Query,
  signal: AbortSignal,
  limit: number,
) {
  if (!files.length) return []
  const host = files[0].host,
    session = host ? fs.get(host) : undefined
  if (session?.workspace?.fallback) return matchByReading(fs, files, q, signal, limit)
  const names = files.map((e) => e.path)
  const flags = [
    ...(!q.caseSensitive ? ['-i'] : []),
    ...(q.wholeWord ? ['-w'] : []),
    ...(!q.regex ? ['-F'] : []),
  ]
  let text = ''
  if (session?.windows) {
    const code = String.raw`
    $p=$args[0];$n=[int]$args[1]
    $pattern=[regex]::new($p,[Text.RegularExpressions.RegexOptions]::CultureInvariant,[timespan]::FromSeconds(1))
    foreach ($file in $args[2..($args.Count-1)]) {
     $i=0
     foreach($line in [IO.File]::ReadLines($file)) {
      $i++; if($line.Contains([char]0)){break}
      if($pattern.IsMatch($line)){[Console]::WriteLine($file+[char]0+$i+':'+$line.Substring(0,[Math]::Min(512,$line.Length))); $n--;if($n -le 0){return}}
     }
    }`
    const pattern =
      (q.caseSensitive ? '' : '(?i)') +
      (q.wholeWord ? '\\b(?:' : '') +
      (q.regex ? q.text : q.text.replace(/[.*+?^$()|[\]\\]/g, '\\$&')) +
      (q.wholeWord ? ')\\b' : '')
    text = await onWindows(session, code, [pattern, String(limit), ...names.map(windowsPath)], signal)
  } else {
    const args = [
      '-nH',
      '--null',
      '--color',
      'never',
      '--max-columns',
      '512',
      '--max-columns-preview',
      '-m',
      String(Math.min(200, limit)),
      ...flags,
      '--',
      q.text,
      ...names,
    ]
    if (session) {
      const script =
        'if command -v rg >/dev/null; then rg "$@"; else shift 9; grep -InHZ -m 200 "$@"; fi; r=$?; [ "$r" -le 1 ]'
      text = (
        await session.exec('sh', ['-c', script, 'resources', ...args], {
          signal,
          maxBufferBytes: 8388608,
          timeoutMilliseconds: 45000,
        })
      ).stdout
    } else {
      try {
        text = (await run(rg, args, { signal, windowsHide: true, timeout: 45000, maxBuffer: 8388608 })).stdout
      } catch (e: any) {
        if (e.code === 1) return []
        if (e.code !== 'ENOENT') throw e
        return matchByReading(fs, files, q, signal, limit)
      }
    }
  }
  const index = new Map(files.map((f) => [session?.windows ? windowsPath(f.path) : f.path, f]))
  const result: Entry[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^([^\0]+)\0(\d+):(.*)$/.exec(line)
    if (!m) continue
    const file = index.get(m[1])
    if (file) result.push({ ...file, line: +m[2], excerpt: m[3].slice(0, 512) })
    if (result.length >= limit) break
  }
  return result
}

export class Discovery {
  readonly cache: PathCache
  constructor(
    private fs: Storage,
    private dir: string,
    private budget: () => Budget,
    private rg: string,
    private useEverything: () => boolean,
  ) {
    this.cache = new PathCache(path.join(dir, 'file-index-v1'), budget)
  }
  // Keep persistent paths tied to the connected account, filesystem and root.
  private async key(root: Location, q: Query, signal: AbortSignal) {
    const s = root.host ? this.fs.get(root.host) : undefined
    const id = s
      ? s.windows
        ? await onWindows(
            s,
            '[Console]::Write([Security.Principal.WindowsIdentity]::GetCurrent().User.Value+"@"+$env:COMPUTERNAME)',
            [],
            signal,
          )
        : (
            await s.exec('sh', ['-c', 'id -u; uname -n; cd "$1" && pwd -P', 'resources', root.path], {
              signal,
            })
          ).stdout
      : 'local'
    return indexId(root, JSON.stringify([s?.config, s?.home, id, q.hidden, q.ignore]))
  }
  async run(
    root: Location,
    q: Query,
    sink: Sink,
    signal: AbortSignal,
    persist: boolean,
    mode: 'index' | 'quick' | 'query' | 'browser' = 'query',
    limit = 2500,
  ) {
    const generation = this.cache.generation
    // Until the remote account can be verified, scan only explicit requests
    // through VS Code Files and keep them out of the account-specific cache.
    const fallback = root.host && this.fs.get(root.host).workspace?.fallback
    if (fallback && mode === 'index') return 0
    const id = fallback ? undefined : await this.key(root, q, signal)
    const filter = criteria(q),
      p = paths(root)
    if (q.content && !q.text) throw Error(tr('Enter text to search for'))
    const hit = new Set<string>()
    const background = mode === 'index'
    const cached = id ? await this.cache.read(id, root, persist) : undefined
    const data: IndexData = {
      root: { host: root.host, path: root.path },
      time: Date.now(),
      files: [],
      omitted: [],
      partial: false,
    }
    let cost = 512,
      full = false
    const cap = Math.min(32, Math.max(this.budget().memory, persist ? this.budget().disk : 0)) * 1048576
    const locate = (name: string) => ({
      host: root.host,
      path: p.resolve(root.path, name.replace(/\/$/, '')),
    })
    const send = (files: Entry[]) => {
      signal.throwIfAborted()
      const out: Entry[] = []
      for (const f of files) {
        const key = locationId(f) + '#' + (f.line ?? 0)
        if (!hit.has(key)) {
          hit.add(key)
          out.push(f)
        }
        if (hit.size >= limit) {
          full = true
          break
        }
      }
      if (out.length) sink.push(out)
    }
    const consume = async (list: string[], save: boolean, optimistic = false) => {
      signal.throwIfAborted()
      if (id && save && !data.partial) {
        for (const x of list) {
          cost += estimate(x)
          if (cost > cap) {
            data.partial = true
            cost -= estimate(x)
            break
          }
          data.files.push(x)
        }
      }
      if (background) return
      const found = filter.names(list)
      let batch: Entry[] = [],
        len = 0
      const flush = async () => {
        if (!batch.length || full) return
        if (q.content) {
          try {
            const lines = await matches(this.fs, this.rg, batch, q, signal, limit - hit.size)
            const counts = new Map<string, number>()
            for (const row of lines) {
              const count = (counts.get(row.path) ?? 0) + 1
              counts.set(row.path, count)
              if (count === 200) sink.partial(tr('Match limit reached in {0}', row.path))
            }
            send(lines)
          } catch (e) {
            signal.throwIfAborted()
            sink.partial(
              String((e as Error).message)
                .split('\n')
                .at(-1)
                ?.slice(0, 200) || tr('Partial results'),
            )
          }
        } else send(batch)
        len = 0
        batch = []
      }
      for (const name of found) {
        if (full) return
        const loc = locate(name)
        if (!contains(root, loc) || sink.excluded?.(loc) || (sink.accept && !sink.accept(loc))) continue
        let file: Entry = {
          ...loc,
          name: basename(loc),
          directory: name.endsWith('/'),
          mtime: 0,
          mode: 0,
          size: 0,
        }
        if (filter.metadata || mode === 'browser' || (optimistic && mode !== 'quick')) {
          const real = await this.fs.existing(loc)
          if (!real || real.link || !filter.accept(real)) continue
          file = real
        }
        if (
          batch.length >= (fallback && q.content ? 1 : 50) ||
          len + loc.path.length > (root.host && this.fs.get(root.host).windows ? 1500 : 3600)
        )
          await flush()
        batch.push(file)
        len += loc.path.length + 5
      }
      await flush()
    }
    const fresh = !!cached && !cached.partial && !cached.omitted.length && Date.now() - cached.time < 20000
    if (cached && !background && (!q.content || fresh)) {
      for (let i = 0; i < cached.files.length && !full; i += 1000) {
        await consume(cached.files.slice(i, i + 1000), false, !fresh)
        if (i % 10000 === 0) await wait()
      }
    }
    if (
      !fresh &&
      !background &&
      !q.content &&
      !root.host &&
      process.platform === 'win32' &&
      this.useEverything() &&
      !q.ignore &&
      !full
    ) {
      try {
        for (let offset = 0; offset < Math.min(2048, limit * 2) && !full;) {
          const result = await everything(this.dir, root.path, q.regex ? '' : q.name, signal, offset, 512)
          await consume(
            result.rows.map((x) => normalize(p.relative(root.path, x.path)) + (x.directory ? '/' : '')),
            false,
            true,
          )
          offset += 512
          if (offset >= result.total) break
        }
      } catch {
        signal.throwIfAborted()
      }
    }
    if ((!fresh || (!background && !hit.size)) && !full) {
      const partial = (dir: Location, reason: string) => {
        data.omitted.push(dir.path)
        sink.partial(reason + ' · ' + dir.path)
      }
      const check = async (dir: Location, n: number) => {
        if (!background && mode !== 'quick' && (await sink.large?.(dir, n))) return true
        partial(dir, tr('Skipped a large folder after {0} entries', n))
        return false
      }
      const max = this.budget().limit
      const deferred: Promise<void>[] = []
      let n = 0,
        rootAllowed = false,
        scannedRoot = false
      const folders: Location[] = [],
        base: string[] = []
      const relative = (d: Location) => normalize(p.relative(root.path, d.path))
      for await (const page of this.fs.directory(root, signal)) {
        for (const item of page) {
          if (
            item.link ||
            reject(item.name) ||
            (!q.hidden && item.name.startsWith('.')) ||
            (q.ignore && item.name === 'node_modules') ||
            sink.excluded?.(item)
          )
            continue
          if (++n >= max && !rootAllowed) {
            if (!(await check(root, n))) {
              full = true
              break
            }
            rootAllowed = true
          }
          if (item.directory) folders.push(item)
          if (item.directory || !q.ignore) base.push(relative(item) + (item.directory ? '/' : ''))
        }
        if (base.length >= 256) {
          await consume(base.splice(0), true)
        }
        if (full) break
      }
      await consume(base, true)
      const scan = async (dir: Location, allowed: boolean, flat: boolean) => {
        const prefix = flat ? '' : relative(dir) + '/'
        let count = 0
        try {
          for await (const rows of this.enumerate(dir, q, signal, flat, allowed ? Infinity : max)) {
            if (full) return
            const batch = rows.map((x) => prefix + x).filter((x) => !sink.excluded?.(locate(x)))
            count += batch.length
            if (!allowed && !flat && count >= max) {
              deferred.push(
                check(dir, count)
                  .then(async (ok) => {
                    if (ok && !full) await scan(dir, true, false)
                  })
                  .catch((e) => {
                    if (!signal.aborted) partial(dir, String(e))
                  }),
              )
              return
            }
            await consume(batch, true)
            if (full) return
          }
        } catch (e) {
          signal.throwIfAborted()
          partial(dir, String((e as Error).message).slice(0, 240))
        }
      }
      // Normal projects take one traversal, independent of their top-level folder count.
      // Switch to per-folder budgets only when the bounded first pass reaches the limit.
      if (!full && folders.length && !sink.excluded) {
        let examined = 0
        try {
          for await (const rows of this.enumerate(root, q, signal, false, max)) {
            if (full) break
            examined += rows.length
            if (examined >= max) break
            const nested = rows.filter(
              (x) => x.replace(/\/$/, '').includes('/') || (q.ignore && !x.endsWith('/')),
            )
            if (nested.length) await consume(nested, true)
          }
          if (examined < max) {
            folders.length = 0
            scannedRoot = true
          }
        } catch (e) {
          signal.throwIfAborted()
          partial(root, String((e as Error).message).slice(0, 160))
        }
      }
      if (!full && q.ignore && !scannedRoot) await scan(root, true, true)
      const worker = async () => {
        while (folders.length && !full) {
          signal.throwIfAborted()
          await scan(folders.pop()!, false, false)
        }
      }
      await Promise.all([worker(), worker(), worker()])
      await Promise.all(deferred)
      if (id && !full && !signal.aborted && !sink.excluded) {
        data.files = [...new Set(data.files)]
        await this.cache.put(id, data, cost, persist, generation).catch((e) => sink.partial(String(e)))
        if (data.partial) sink.partial(tr('Index capacity reached. Search continued without caching.'))
      }
    }
    if (full) sink.partial(tr('Result limit or folder limit reached'))
    return hit.size
  }
  private async *enumerate(
    dir: Location,
    q: Query,
    signal: AbortSignal,
    flat: boolean,
    max: number,
  ): AsyncGenerator<string[]> {
    const s = dir.host ? this.fs.get(dir.host) : undefined
    const flags = [
      '--files',
      '--null',
      '--threads',
      '1',
      ...(q.hidden ? ['--hidden'] : []),
      ...(!q.ignore ? ['--no-ignore'] : []),
      ...(flat ? ['--max-depth', '1'] : []),
      '-g',
      '!.git',
      '-g',
      '!.resources-backups',
      ...(q.ignore ? ['-g', '!node_modules'] : []),
    ]
    const dirs = new Set<string>()
    function withDirs(files: string[]) {
      const rows: string[] = []
      for (const file of files) {
        const name = file.replace(/^\.\//, '')
        if (!name || name.startsWith('/') || name.split('/').includes('..')) continue
        let prefix = ''
        for (const part of name.split('/').slice(0, -1)) {
          prefix += part + '/'
          if (!dirs.has(prefix)) {
            dirs.add(prefix)
            rows.push(prefix)
          }
        }
        rows.push(name)
      }
      return rows
    }
    if (!s) {
      try {
        const proc = spawn(this.rg, flags, {
          cwd: dir.path,
          signal,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let error = '',
          rest = ''
        proc.stderr.on('data', (b) => {
          error = (error + b).slice(0, 500)
        })
        const ended = new Promise<number | string | null>((resolve) => {
          proc.on('error', (e: any) => resolve(e.code))
          proc.on('close', resolve)
        })
        try {
          for await (const chunk of proc.stdout.setEncoding('utf8')) {
            signal.throwIfAborted()
            const parts = (rest + chunk).split('\0')
            rest = parts.pop()!
            for (let i = 0; i < parts.length; i += 512) yield withDirs(parts.slice(i, i + 512).map(normalize))
          }
          const code = await ended
          if (code === 0 || code === 1) return
          if (code !== 'ENOENT') throw Error(error || String(code))
        } finally {
          proc.kill()
        }
      } catch (e: any) {
        if (e.code !== 'ENOENT') throw e
      }
    } else if (!s.windows && !s.workspace?.fallback) {
      const script = String.raw`
       cd "$1" || exit 1
       start=$2; count=$3; flat=$4; shift 4
       if command -v rg >/dev/null && head -z -n 1 </dev/null 2>/dev/null; then
         rg "$@" | tail -z -n "+$((start+1))" | head -z -n "$count"
       else exit 46; fi
     `
      // Ask for all paths up to the bounded first page. Continue only with explicit consent.
      const page = 16384
      let offset = 0
      try {
        while (true) {
          const { stdout, stderr } = await s.exec(
            'sh',
            [
              '-c',
              script,
              'resources',
              dir.path,
              String(offset),
              String(Math.min(max - offset, page)),
              flat ? '1' : '0',
              ...flags,
            ],
            { signal, maxBufferBytes: 8388608, timeoutMilliseconds: 45000 },
          )
          if (stderr) throw Error(stderr)
          const rows = stdout.split('\0').filter(Boolean)
          yield withDirs(rows)
          offset += rows.length
          if (rows.length < page || offset >= max) return
        }
      } catch (e) {
        signal.throwIfAborted()
        if (offset) throw e
      }
    }
    const pending = [dir]
    while (pending.length) {
      const base = pending.pop()!
      for await (const list of this.fs.directory(base, signal)) {
        const out: string[] = []
        for (const f of list) {
          if (
            f.link ||
            reject(f.name) ||
            (!q.hidden && f.name.startsWith('.')) ||
            (q.ignore && f.name === 'node_modules')
          )
            continue
          if (f.directory) {
            if (flat) continue
            pending.push(f)
          }
          out.push(normalize(paths(dir).relative(dir.path, f.path)) + (f.directory ? '/' : ''))
        }
        yield out
      }
    }
  }
}
