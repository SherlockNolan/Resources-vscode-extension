import simplifiedChinese from './i18n.zh-cn.json'

const chinese: Readonly<Record<string, string>> = simplifiedChinese
let language = 'en'

export function setDisplayLanguage(value: string) {
  try {
    language = Intl.getCanonicalLocales(value)[0] || 'en'
  } catch {
    language = 'en'
  }
}

export function displayLanguage() {
  return language
}

export function tr(message: string, ...values: (string | number)[]): string {
  const localized =
    /^zh(?:$|-(?:CN|SG|Hans)(?:-|$))/i.test(language) && Object.hasOwn(chinese, message)
      ? chinese[message]
      : message
  return localized.replace(/\{(\d+)\}/g, (match, index: string) => String(values[Number(index)] ?? match))
}
