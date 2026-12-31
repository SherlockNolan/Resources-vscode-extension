import * as v from 'vscode'
import { parse } from 'jsonc-parser/lib/esm/main'

type Names = Record<string, string>
type Associations = {
  file?: string
  folder?: string
  folderExpanded?: string
  rootFolder?: string
  rootFolderExpanded?: string
  fileNames?: Names
  fileExtensions?: Names
  languageIds?: Names
  folderNames?: Names
  folderNamesExpanded?: Names
}
type Definition = {
  iconPath?: string
  fontCharacter?: string
  fontColor?: string
  fontId?: string
  fontSize?: string
}
export interface IconTheme extends Associations {
  iconDefinitions: Record<string, Definition>
  fonts?: { id: string; src: { path: string }[]; size?: string }[]
  hidesExplorerArrows?: boolean
  light?: Associations
  highContrast?: Associations
}

// Resolve the user's installed theme, never paths from the opened workspace.
// Asset access stays restricted to the theme extension and this extension's dist.
export function currentIconTheme() {
  const id = v.workspace.getConfiguration('workbench').get<string | null>('iconTheme')
  if (!id) return null
  for (const ext of v.extensions.all) {
    const info = ext.packageJSON.contributes?.iconThemes?.find((entry: { id: string }) => entry.id === id)
    if (!info) continue
    return { base: ext.extensionUri, manifest: v.Uri.joinPath(ext.extensionUri, info.path) }
  }
}
export async function loadIconTheme(web: v.Webview, theme: ReturnType<typeof currentIconTheme>) {
  if (!theme) return theme
  const { base, manifest } = theme
  try {
    const data: IconTheme = parse(Buffer.from(await v.workspace.fs.readFile(manifest)).toString('utf8'))
    // Seti and many other themes map programming languages rather than extensions.
    for (const group of [data, data.light, data.highContrast]) {
      if (!group?.languageIds) continue
      const extensions = (group.fileExtensions ??= {})
      for (const extension of v.extensions.all) {
        for (const language of extension.packageJSON.contributes?.languages ?? []) {
          const icon = group.languageIds[language.id]
          if (icon)
            for (const name of language.extensions ?? []) extensions[name.slice(1).toLowerCase()] ??= icon
        }
      }
    }
    const asset = (name: string) => {
      const file = v.Uri.joinPath(manifest, '..', name)
      if (!file.path.startsWith(base.path + '/')) return ''
      return web.asWebviewUri(file).toString()
    }
    for (const value of Object.values(data.iconDefinitions))
      if (value.iconPath) value.iconPath = asset(value.iconPath)
    for (const font of data.fonts ?? []) for (const source of font.src) source.path = asset(source.path)
    return data
  } catch {
    // Missing/invalid third-party theme. The tree remains usable with Codicons.
    return
  }
}
