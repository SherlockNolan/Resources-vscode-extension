const assert = require('node:assert/strict')
const { test } = require('node:test')
const { commands, menus } = require('../package.json').contributes

const hidden = new Set(menus.commandPalette.filter((m) => m.when === 'false').map((m) => m.command))
const visible = commands.filter((c) => !hidden.has(c.command))

for (const locale of ['package.nls.json', 'package.nls.zh-cn.json']) {
  test(`Command Palette uses one Resources category and distinct actions in ${locale}`, () => {
    const labels = require('../' + locale)
    const titles = new Map()
    for (const { command, category, title } of visible) {
      assert.equal(category, 'Resources', command)
      const label = labels[title.slice(1, -1)]
      assert.ok(label?.trim(), command)
      assert.doesNotMatch(label, /[:：]|^Resources\b|\bOpen\s*Full\b/i, command)
      assert.ok(!titles.has(label), `${command} shares its label with ${titles.get(label)}`)
      titles.set(label, command)
    }
  })
}
