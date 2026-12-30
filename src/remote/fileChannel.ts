import type { RemoteRequest } from './protocol'

export class FileChannel {
  constructor(private request: <T>(request: Extract<RemoteRequest, { type: 'fs' }>) => Promise<T>) {}
  private io<T = any>(method: string, ...args: unknown[]) {
    return this.request<T>({ type: 'fs', method, args })
  }
  attrs(st: { mode: number; size: number; mtimeMs: number; directory: boolean; link: boolean }) {
    return { ...st, isDirectory: () => st.directory, isSymbolicLink: () => st.link }
  }
  async *directory(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const id = await this.io('opendir', path)
    try {
      while (true) {
        signal?.throwIfAborted()
        const results = await this.io<{ filename: string; attrs: any }[]>('readdir', id)
        if (!results.length) break
        yield results
          .filter((r) => r.attrs)
          .map(({ filename, attrs }) => ({ filename, attrs: this.attrs(attrs) }))
      }
    } finally {
      await this.io('close', id)
    }
  }
  async call<T = void>(method: string, ...args: any[]): Promise<T> {
    const [key, value, start, size, offset] = args
    let result
    switch (method) {
      case 'stat':
      case 'lstat':
        result = this.attrs(await this.io(method, key))
        break
      case 'readData': {
        const bytes = Buffer.from(await this.io('read', key, size, offset), 'base64')
        if (bytes.length > size) throw Error('Invalid remote file block')
        result = bytes.copy(value, start)
        break
      }
      case 'writeData':
        await this.io('write', key, value.subarray(start, start + size).toString('base64'), offset)
        break
      default:
        result = await this.io(method, ...args)
    }
    return result as T
  }
}
