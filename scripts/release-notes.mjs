import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const [output, ...publishedTags] = process.argv.slice(2)
if (!output) throw Error('Usage: node scripts/release-notes.mjs <output> [published stable tags...]')

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const tag = 'v' + manifest.version
const stableTag = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
if (!stableTag.test(tag)) throw Error('Expected a stable X.Y.Z package version')

function compareVersions(a, b) {
  const parts = (value) => value.slice(1).split('.').map(Number)
  const [major, minor, patch] = parts(a)
  const [otherMajor, otherMinor, otherPatch] = parts(b)
  return major - otherMajor || minor - otherMinor || patch - otherPatch
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trimEnd()
const head = git('rev-parse', 'HEAD')
const published = new Set(publishedTags.filter((name) => stableTag.test(name)))
const previous = git('tag', '--list', '--merged', head, '--sort=-version:refname', 'v*')
  .split(/\r?\n/)
  .find((name) => published.has(name) && compareVersions(name, tag) < 0)

const sections = readFileSync('CHANGELOG.md', 'utf8')
  .replaceAll('\r\n', '\n')
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const [heading, ...body] = section.split('\n')
    return { heading: heading.trim(), body: body.join('\n').trim() }
  })

const highlights = sections.filter(({ heading, body }) => {
  const versionTag = 'v' + heading
  return (
    body &&
    stableTag.test(versionTag) &&
    compareVersions(versionTag, tag) <= 0 &&
    (!previous || compareVersions(versionTag, previous) > 0)
  )
})
if (!highlights.some(({ heading }) => heading === manifest.version)) {
  const unreleased = sections.find(({ heading }) => heading === 'Unreleased')
  if (unreleased?.body) highlights.unshift({ heading: manifest.version, body: unreleased.body })
}

const repo = process.env.GITHUB_REPOSITORY
  ? (process.env.GITHUB_SERVER_URL || 'https://github.com') + '/' + process.env.GITHUB_REPOSITORY
  : manifest.repository.url.replace(/\.git$/, '')
const range = previous ? previous + '..' + head : head
const commits = git(
  'log',
  '--no-merges',
  '--encoding=UTF-8',
  '--format=%H%x09%s',
  '--max-count=101',
  range,
  '--',
)
  .split(/\r?\n/)
  .filter(Boolean)
const notes = []
if (highlights.length) {
  notes.push('## 更新内容')
  for (const { heading, body } of highlights) notes.push('### ' + heading + '\n\n' + body)
}
if (commits.length) {
  notes.push('## 提交记录')
  notes.push(
    commits
      .slice(0, 100)
      .map((line) => {
        const separator = line.indexOf('\t')
        const sha = line.slice(0, separator)
        const subject = line.slice(separator + 1).replace(/[\\[\]<>*_@]/g, '\\$&')
        return '- ' + subject + ' ([' + sha.slice(0, 7) + '](' + repo + '/commit/' + sha + '))'
      })
      .join('\n'),
  )
  if (commits.length > 100) notes.push('上面列出最近 100 条提交。')
}
notes.push(
  previous
    ? '[完整对比 ' + previous + ' → ' + tag + '](' + repo + '/compare/' + previous + '...' + head + ')'
    : '[查看截至 ' + tag + ' 的提交记录](' + repo + '/commits/' + head + ')',
)
writeFileSync(output, notes.join('\n\n') + '\n', 'utf8')
console.log(
  'Generated notes for ' + tag + (previous ? ' since ' + previous : ' without a previous published tag'),
)
