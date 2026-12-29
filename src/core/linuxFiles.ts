import type { Session } from './ssh'
import { tr } from '../i18n'

// The dispatcher frames UTF-8 text. Encode binary file blocks and use NUL-delimited
// metadata so that filenames are never parsed as shell code or split on newlines.
const format = '%f %s %Y %n'
function record(text: string) {
  const match = /^([a-f\d]+) (\d+) (-?\d+) ([\s\S]+)$/i.exec(text)
  if (!match) throw Error(tr('Invalid file metadata'))
  const mode = parseInt(match[1], 16)
  return {
    filename: match[4].split('/').pop()!,
    attrs: {
      mode,
      size: Number(match[2]),
      mtime: Number(match[3]),
      isDirectory: () => (mode & 0o170000) === 0o040000,
      isSymbolicLink: () => (mode & 0o170000) === 0o120000,
    },
  }
}
export class LinuxFiles {
  constructor(private session: Pick<Session, 'exec'>) {}
  private async run(script: string, args: string[], options: object = {}) {
    const result = await this.session.exec('sh', ['-c', script, 'resources', ...args], {
      timeoutMilliseconds: 60000,
      ...options,
    })
    return result.stdout
  }
  async *directory(dir: string, signal?: AbortSignal) {
    const text = await this.run(
      'cd "$1" || exit 1; find . -mindepth 1 -maxdepth 1 -exec stat --printf "$2\\0" {} +',
      [dir, format],
      { signal, maxBufferBytes: 64 * 1024 * 1024 },
    )
    const names = text.split('\0')
    if (names.pop() !== '') throw Error(tr('Invalid file metadata'))
    for (let i = 0; i < names.length; i += 256) {
      signal?.throwIfAborted()
      yield names.slice(i, i + 256).map(record)
    }
  }
  async call<T = void>(method: string, ...args: unknown[]): Promise<T> {
    const file = String(args[0])
    switch (method) {
      case 'stat':
      case 'lstat': {
        const result = await this.run(
          'if ! [ -e "$1" ] && ! [ -L "$1" ]; then exit 44; fi; stat ' +
            (method === 'stat' ? '-L ' : '') +
            '--printf "$2" -- "$1"',
          [file, format],
        ).catch((e) => {
          if (e.exitCode === 44) e.code = 'ENOENT'
          throw e
        })
        return record(result).attrs as T
      }
      case 'realpath':
        return (await this.run('realpath -- "$1"', [file])).replace(/\n$/, '') as T
      case 'mkdir':
        await this.run('mkdir -- "$1"', [file])
        break
      case 'chmod':
        await this.run('chmod -- "$2" "$1"', [file, Number(args[1]).toString(8)])
        break
      case 'rmdir':
        await this.run('rmdir -- "$1"', [file])
        break
      case 'unlink':
        await this.run('unlink -- "$1"', [file])
        break
      case 'rename':
      case 'ext_openssh_rename':
        await this.run(
          method === 'rename'
            ? 'mv -nT -- "$1" "$2" && ! [ -e "$1" ] && ! [ -L "$1" ]'
            : 'mv -fT -- "$1" "$2"',
          [file, String(args[1])],
        )
        break
      case 'open':
        if (args[1] === 'wx') await this.run('umask 077; set -C; : > "$1"', [file])
        return file as T
      case 'close':
        break
      case 'readData':
      case 'writeData': {
        const [, buffer, offset, length, position] = args as [unknown, Buffer, number, number, number]
        if (method === 'writeData') {
          await this.run(
            'dd of="$1" bs=32768 seek="$2" oflag=seek_bytes,nofollow conv=notrunc,nocreat status=none',
            [file, String(position)],
            { input: buffer.subarray(offset, offset + length) },
          )
        } else {
          const text = await this.run(
            '{ dd if="$1" bs=32768 skip="$2" count="$3" iflag=skip_bytes,count_bytes status=none && printf .; } | base64',
            [file, String(position), String(length)],
          )
          const bytes = Buffer.from(text, 'base64')
          if (bytes.at(-1) !== 46 || bytes.length > length + 1) throw Error(tr('The file changed'))
          return bytes.copy(buffer, offset, 0, bytes.length - 1) as T
        }
        break
      }
      default:
        throw Error(method)
    }
    return undefined as T
  }
}
