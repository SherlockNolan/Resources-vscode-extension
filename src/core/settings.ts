import * as v from 'vscode'

// Older settings used the original publisher followed by the product title.
// Migrate only declared keys, at the scope where the user explicitly set them.
export async function migrateSettings(ctx: v.ExtensionContext) {
  const { title, properties } = ctx.extension.packageJSON.contributes.configuration
  const previous = 'personal' + title
  if (!v.workspace.getConfiguration().has(previous)) return
  const targets = [
    [v.ConfigurationTarget.Global, 'globalValue'],
    [v.ConfigurationTarget.Workspace, 'workspaceValue'],
  ] as const
  for (const [key, schema] of Object.entries(properties as Record<string, { scope?: string }>)) {
    if (!key.startsWith('resources.')) continue
    const oldKey = previous + key.slice('resources'.length)
    for (const [target, field] of targets) {
      if (target === v.ConfigurationTarget.Workspace && (!v.workspace.isTrusted || schema.scope === 'application'))
        continue
      const config = v.workspace.getConfiguration()
      const value = config.inspect(oldKey)?.[field]
      if (value === undefined || config.inspect(key)?.[field] !== undefined) continue
      try {
        await config.update(key, value, target)
        await v.workspace.getConfiguration().update(oldKey, undefined, target)
      } catch (error) {
        console.warn('Resources: could not migrate setting', key, error)
      }
    }
  }
}
