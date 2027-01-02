import type { Location, SearchOptions } from '../types'
export interface Query extends SearchOptions {
  changedOnly: boolean
  openOnly: boolean
  content: boolean
  name: string
  text: string
  include: string
  exclude: string
  extension: string
  kind: 'any' | 'file' | 'folder'
  minimum: string
  maximum: string
  after: string
  before: string
  hidden: boolean
  ignore: boolean
}
export const emptyQuery: Query = {
  changedOnly: false,
  openOnly: false,
  content: false,
  name: '',
  text: '',
  include: '',
  exclude: '',
  extension: '',
  kind: 'any',
  minimum: '',
  maximum: '',
  after: '',
  before: '',
  hidden: false,
  ignore: true,
  caseSensitive: false,
  wholeWord: false,
  regex: false,
}
export type Scope = Location & { id: string; online: boolean; kind?: string; label?: string }
