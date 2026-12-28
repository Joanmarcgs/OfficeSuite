import { readDocx } from './ooxmlReader'
import type { JSONContent } from '@tiptap/core'
import type { PageSettings } from './pageSettings'

export interface ImportResult {
  doc: JSONContent
  warnings: string[]
  pageSettings?: PageSettings
}

export async function docxToJson(data: ArrayBuffer): Promise<ImportResult> {
  return readDocx(data)
}
