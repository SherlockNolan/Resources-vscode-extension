import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type * as v from 'vscode'
import { clean } from './runner'

export interface GitPrompt {
  kind: 'confirm' | 'access' | 'error'
  title: string
  detail: string
  buttons: string[]
}
type Presenter = (prompt: GitPrompt, signal?: AbortSignal) => Promise<string | undefined>

// Each asynchronous operation keeps the view it came from, even across retries.
const scope = new AsyncLocalStorage<Presenter>()
export const gitDialogs = {
  standalone: undefined as Presenter | undefined,
  run<T>(present: Presenter, operation: () => T) {
    return scope.run(present, operation)
  },
  async ask(prompt: GitPrompt, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const present = scope.getStore() ?? this.standalone
    if (!present) return
    const choice = await present(
      { ...prompt, title: clean(prompt.title), detail: clean(prompt.detail) },
      signal,
    )
    signal?.throwIfAborted()
    return choice && prompt.buttons.includes(choice) ? choice : undefined
  },
}

type Pending = {
  id: string
  prompt: GitPrompt
  finish: (choice?: string) => void
}

export class GitDialogHost {
  private pending: Pending[] = []
  private ready = false
  private disposed = false
  constructor(private readonly web: v.Webview) {}

  readonly present: Presenter = (prompt, signal) =>
    new Promise((resolve) => {
      if (this.disposed || signal?.aborted) return resolve(undefined)
      const cancel = () => item.finish()
      const item: Pending = {
        id: randomUUID(),
        prompt,
        finish: (choice) => {
          const index = this.pending.indexOf(item)
          if (index < 0) return
          this.pending.splice(index, 1)
          signal?.removeEventListener('abort', cancel)
          resolve(choice)
          if (!index && this.ready && !this.disposed) {
            void this.post({ type: 'gitDialogClose', id: item.id })
            this.next()
          }
        },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      this.pending.push(item)
      if (this.pending.length === 1) this.next()
    })

  private next() {
    const item = this.pending[0]
    if (!item || !this.ready) return
    void this.post({ type: 'gitDialog', id: item.id, ...item.prompt }).then((sent) => {
      if (!sent) item.finish()
    })
  }

  private async post(message: object) {
    // VS Code may dispose the view while a prompt or its dismissal is in flight.
    try {
      return await this.web.postMessage(message)
    } catch {
      return false
    }
  }

  receive(m: { type: string; id?: string; choice?: number }) {
    if (m.type === 'ready') {
      if (this.ready) this.cancelAll()
      this.ready = true
      this.next()
    }
    if (m.type !== 'gitDialogReply') return false
    const item = this.pending[0]
    if (item && item.id === m.id && this.ready) {
      // Only the host decides which choices are valid. Missing or invalid choices cancel.
      item.finish(Number.isSafeInteger(m.choice) ? item.prompt.buttons[m.choice!] : undefined)
    }
    return true
  }
  private cancelAll() {
    this.ready = false
    for (const item of [...this.pending]) item.finish()
  }
  dispose() {
    this.disposed = true
    this.cancelAll()
  }
}
