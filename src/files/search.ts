import { Script, createContext } from 'node:vm'
import { tr } from '../i18n'
import type { Query } from './query'
import type { SearchOptions } from '../types'
import { buildFilenameSearchCommand, LEGACY_TOOLS } from './searchCommandBuilder'

export const searchLimit = 300

export function compileSearch(text: string, options: SearchOptions) {
  const source = options.regex ? text : text.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
  // Unlike JS \b, include non-ASCII letters and numbers in word boundaries.
  const word = '[\\p{L}\\p{M}\\p{N}_]'
  const pattern = options.wholeWord ? '(?<!' + word + ')(?:' + source + ')(?!' + word + ')' : source
  try {
    // An incomplete character class must not consume the closing word boundary.
    if (options.wholeWord && options.regex) new RegExp(source, 'u')
    return new RegExp(pattern, options.caseSensitive ? 'u' : 'iu')
  } catch {
    throw new Error(tr('Invalid regular expression'))
  }
}

// Run user regexes with a deadline per directory or file. Only fixed code runs in
// the VM, and neither patterns nor filenames are interpolated into that code.
const matchNames = new Script('values.map(value => pattern.test(value))')
const firstLine = new Script('values.findIndex(value => pattern.test(value))')
export function localMatcher(pattern: RegExp, regex: boolean) {
  if (!regex)
    return {
      names: (values: string[]) => values.map((s) => pattern.test(s)),
      line: (values: string[]) => values.findIndex((s) => pattern.test(s)),
    }
  const context = createContext({ pattern })
  function bounded(script: Script, values: string[]) {
    context.values = values
    try {
      return script.runInContext(context, { timeout: 250 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error
      throw new Error(tr('The regular expression took too long. Simplify it and try again.'))
    } finally {
      context.values = undefined
    }
  }
  return {
    names: (values: string[]): boolean[] => bounded(matchNames, values),
    line: (values: string[]): number => bounded(firstLine, values),
  }
}

// Never evaluate user-provided source. Bound regex work just as we do in localMatcher.
const replaceLines = new Script(`let total = 0; lines.map(line=>line.replace(pattern,(match,...args)=>{
  const groups=typeof args.at(-1)==='object'?args.pop():undefined
  args.splice(-2)
  let text=regex?replacement.replace(/\\$(\\$|&|[0-9]{1,2}|<[^>]+>)/g,(token,key)=>{
    if(key==='$')return '$'
    if(key==='&'||key==='0')return match
    if(key.startsWith('<'))return groups?groups[key.slice(1,-1)]??'':token
    const n=Number(key)
    return n>0&&n<=args.length?args[n-1]??'':token
  }):replacement
  total += text.length
  if (total > 8388608) throw new RangeError('Replacement too large')
  if(!preserve||!match||match.toLowerCase()===match.toUpperCase())return text
  if(match===match.toUpperCase())return text.toUpperCase()
  if(match===match.toLowerCase())return text.toLowerCase()
  return match[0]===match[0].toUpperCase()?text.charAt(0).toUpperCase()+text.slice(1):text
}))`)
export function replaced(lines: string[], q: Query, replacement: string, preserve: boolean): string[] {
  const re = compileSearch(q.text, q)
  const pattern = new RegExp(re.source, re.flags + 'g')
  return replaceLines.runInContext(createContext({ lines, pattern, regex: q.regex, replacement, preserve }), {
    timeout: 250,
  })
}

// Filter basenames in batches. grep reports matching positions, which map back
// to the original arguments without treating paths as shell code or regex input.
const filterNames = [
  'for file do',
  '  printf "%s\\n" "${file##*/}"',
  'done | grep -n "$search_flags" -- "$search_pattern" | {',
  '  current=1',
  '  while IFS=: read -r index rest; do',
  '    shift "$((index-current))"',
  '    printf "%s\\n" "$1"',
  '    current=$index',
  '  done',
  '}',
].join('\n')

const remoteSearch = String.raw`
export LC_ALL=C.UTF-8
pattern=$1 root=$2 flags=$3
if [ "$4" = regex ]; then
  if printf 'a\n' | grep -Pq -- a 2>/dev/null; then
    flags="$flags"P
  else
    flags="$flags"E
  fi
  grep "$flags" -- "$pattern" </dev/null >/dev/null
  [ "$?" -le 1 ] || exit 65
else
  flags="$flags"F
fi
if [ "$5" = content ]; then
  grep -rInH -m "$7" "$flags" --exclude-dir=.git --exclude-dir=node_modules -- "$pattern" "$root" 2>/dev/null
else
  export search_flags="$flags" search_pattern="$pattern"
  find "$root" -mindepth 1 \( -name .git -o -name node_modules \) -prune -o \
    \( -type f -o -type d \) ! -name '*
*' -exec sh -c "$6" files {} + 2>/dev/null
fi | head -n "$7"
`

export function remoteSearchArgs(root: string, text: string, content: boolean, options: SearchOptions) {
  if (!content && !options.regex && !options.wholeWord) {
    const { command } = buildFilenameSearchCommand(
      {
        pattern: text.replace(/[\\*?[]/g, '\\$&'),
        searchPaths: [root],
        caseSensitive: options.caseSensitive,
        excludePattern: '.git,node_modules',
        maxResults: searchLimit,
        findType: 'both',
      },
      LEGACY_TOOLS,
      true,
    )
    return ['-c', 'export LC_ALL=C.UTF-8\n' + command]
  }
  const flags = '-s' + (options.caseSensitive ? '' : 'i') + (options.wholeWord ? 'w' : '')
  return [
    '-c',
    remoteSearch,
    'search',
    text,
    root,
    flags,
    options.regex ? 'regex' : 'literal',
    content ? 'content' : 'name',
    filterNames,
    String(searchLimit),
  ]
}
