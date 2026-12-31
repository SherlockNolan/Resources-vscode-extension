import type { IconTheme } from '../src/files/iconTheme'

const fonts: FontFace[] = []
let icons: IconTheme | undefined | null
export function setIcons(theme?: IconTheme | null) {
  for (const font of fonts.splice(0)) document.fonts.delete(font)
  icons = theme
  for (const [index, font] of theme?.fonts?.entries() ?? []) {
    const src = font.src.find((source) => source.path)?.path
    if (!src) continue
    const face = new FontFace('ExplorerIcons' + index, 'url(' + JSON.stringify(src) + ')')
    fonts.push(face)
    document.fonts.add(face)
  }
}

export function fileIcon(name: string, directory: boolean, expanded: boolean, root = false) {
  if (icons === null) return
  const icon = document.createElement('span')
  icon.className = 'fileIcon'
  if (icons) {
    const light =
      document.body.classList.contains('vscode-light') ||
      document.body.classList.contains('vscode-high-contrast-light')
    const hc = document.body.className.includes('high-contrast')
    const overrides = hc && icons.highContrast ? icons.highContrast : light ? icons.light : undefined
    const key = name.toLowerCase()
    const lookup = (
      section: 'fileNames' | 'fileExtensions' | 'folderNames' | 'folderNamesExpanded',
      key: string,
    ) => overrides?.[section]?.[key] || icons?.[section]?.[key]
    let id: string | undefined
    if (directory) {
      if (root)
        id = expanded
          ? overrides?.rootFolderExpanded || icons.rootFolderExpanded
          : overrides?.rootFolder || icons.rootFolder
      if (!id && expanded)
        id = lookup('folderNamesExpanded', key) || overrides?.folderExpanded || icons.folderExpanded
      id ||= lookup('folderNames', key) || overrides?.folder || icons.folder
    } else {
      id = lookup('fileNames', key)
      for (let dot = key.indexOf('.'); !id && dot !== -1; dot = key.indexOf('.', dot + 1))
        id = lookup('fileExtensions', key.slice(dot + 1))
      id ||= overrides?.file || icons.file
    }
    const def = id && icons.iconDefinitions[id]
    if (def) {
      if (def.iconPath) {
        icon.style.backgroundImage = 'url(' + JSON.stringify(def.iconPath) + ')'
        return icon
      }
      if (def.fontCharacter) {
        const index = Math.max(0, icons.fonts?.findIndex((f) => f.id === def.fontId) ?? 0)
        icon.style.fontFamily = 'ExplorerIcons' + index
        icon.style.fontSize = def.fontSize || icons.fonts?.[index]?.size || '100%'
        icon.style.color = def.fontColor || ''
        icon.textContent = def.fontCharacter.replace(/\\([0-9a-f]{1,6})/gi, (_, hex) =>
          String.fromCodePoint(parseInt(hex, 16)),
        )
        return icon
      }
    }
  }
  if (directory) return
  icon.classList.add('codicon', 'codicon-file')
  return icon
}
