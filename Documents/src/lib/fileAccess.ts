const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PDF_MIME = 'application/pdf'

export interface OpenedFile {
  name: string
  data: ArrayBuffer
  handle: FileSystemFileHandle | null
}

export function supportsFileSystemAccess(): boolean {
  return typeof window !== 'undefined' && 'showOpenFilePicker' in window
}

// A single Open action that accepts both file types — the caller decides
// docx-editor vs PDF-viewer mode from the returned file's name (same
// extension check already used for the launchQueue/file-handler path in
// App.tsx), so there's one "Open…" entry point instead of a separate one
// per format.
export async function openDocxOrPdfFile(): Promise<OpenedFile | null> {
  if (supportsFileSystemAccess()) {
    let handles: FileSystemFileHandle[]
    try {
      handles = await window.showOpenFilePicker({
        types: [
          {
            description: 'Word or PDF document',
            accept: { [DOCX_MIME]: ['.docx'], [PDF_MIME]: ['.pdf'] },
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
    input.accept = '.docx,.pdf'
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
export async function pickDocxOrPdfHandle(): Promise<FileSystemFileHandle | null> {
  try {
    const [handle] = await window.showOpenFilePicker({
      types: [
        {
          description: 'Word or PDF document',
          accept: { [DOCX_MIME]: ['.docx'], [PDF_MIME]: ['.pdf'] },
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

export async function saveDocxToHandle(
  handle: FileSystemFileHandle,
  blob: Blob,
): Promise<void> {
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

export async function saveDocxAs(
  blob: Blob,
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  if (supportsFileSystemAccess()) {
    let handle: FileSystemFileHandle
    try {
      handle = await window.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'Word document',
            accept: { [DOCX_MIME]: ['.docx'] },
          },
        ],
      })
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return null
      throw err
    }
    await saveDocxToHandle(handle, blob)
    return handle
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return null
}

export async function savePdfAs(
  blob: Blob,
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  if (supportsFileSystemAccess()) {
    let handle: FileSystemFileHandle
    try {
      handle = await window.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'PDF document',
            accept: { [PDF_MIME]: ['.pdf'] },
          },
        ],
      })
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return null
      throw err
    }
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return handle
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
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

export function consumeFileHandlerLaunch(
  callback: (file: OpenedFile) => void,
): void {
  if (!window.launchQueue) return
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files[0]
    if (!handle) return
    const file = await handle.getFile()
    callback({ name: file.name, data: await file.arrayBuffer(), handle })
  })
}
