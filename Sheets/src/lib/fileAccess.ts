const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const CSV_MIME = 'text/csv'
const TSV_MIME = 'text/tab-separated-values'

export interface OpenedFile {
  name: string
  data: ArrayBuffer
  handle: FileSystemFileHandle | null
}

export function supportsFileSystemAccess(): boolean {
  return typeof window !== 'undefined' && 'showOpenFilePicker' in window
}

export async function openWorkbookFile(): Promise<OpenedFile | null> {
  if (supportsFileSystemAccess()) {
    let handles: FileSystemFileHandle[]
    try {
      handles = await window.showOpenFilePicker({
        types: [
          {
            description: 'Spreadsheet',
            accept: { [XLSX_MIME]: ['.xlsx'], [CSV_MIME]: ['.csv'], [TSV_MIME]: ['.tsv'] },
          },
        ],
        excludeAcceptAllOption: false,
        multiple: false,
      })
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return null
      throw err
    }
    const handle = handles[0]
    const file = await handle.getFile()
    return { name: file.name, data: await file.arrayBuffer(), handle }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.xlsx,.csv,.tsv'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) {
        resolve(null)
        return
      }
      resolve({ name: file.name, data: await file.arrayBuffer(), handle: null })
    }
    input.click()
  })
}

/** Just the file picker — returns the handle without reading the file. */
export async function pickWorkbookHandle(): Promise<FileSystemFileHandle | null> {
  try {
    const [handle] = await window.showOpenFilePicker({
      types: [
        {
          description: 'Spreadsheet',
          accept: { [XLSX_MIME]: ['.xlsx'], [CSV_MIME]: ['.csv'], [TSV_MIME]: ['.tsv'] },
        },
      ],
      multiple: false,
    })
    return handle ?? null
  } catch (err) {
    if ((err as DOMException).name === 'AbortError') return null
    throw err
  }
}

async function saveBlobToHandle(handle: FileSystemFileHandle, blob: Blob): Promise<void> {
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

export const saveWorkbookToHandle = saveBlobToHandle

function downloadBlob(blob: Blob, suggestedName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function saveWorkbookAs(blob: Blob, suggestedName: string): Promise<FileSystemFileHandle | null> {
  if (supportsFileSystemAccess()) {
    let handle: FileSystemFileHandle
    try {
      handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{ description: 'Excel workbook', accept: { [XLSX_MIME]: ['.xlsx'] } }],
      })
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return null
      throw err
    }
    await saveBlobToHandle(handle, blob)
    return handle
  }

  downloadBlob(blob, suggestedName)
  return null
}

interface LaunchParams {
  files: FileSystemFileHandle[]
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void
}

declare global {
  interface Window {
    launchQueue?: LaunchQueue
  }
}

export function consumeFileHandlerLaunch(callback: (file: OpenedFile) => void): void {
  if (!window.launchQueue) return
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files[0]
    if (!handle) return
    const file = await handle.getFile()
    callback({ name: file.name, data: await file.arrayBuffer(), handle })
  })
}
