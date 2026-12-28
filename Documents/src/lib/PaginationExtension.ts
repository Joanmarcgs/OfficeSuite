import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { computePageBreaks, SPACER_ATTR, type PaginationGeometry, type TableSplit } from './pagination'

export const paginationPluginKey = new PluginKey<PaginationState>('pagination')

interface PaginationState {
  decorations: DecorationSet
  dirty: boolean
}

interface RecomputeMeta {
  decorations: DecorationSet
}

interface ForceMeta {
  forceRecompute: true
}

/** Dispatches a no-op transaction that marks pagination dirty, so geometry changes (margins, page size) trigger a recompute even though the document itself didn't change. */
export function triggerPaginationRecompute(view: EditorView): void {
  const meta: ForceMeta = { forceRecompute: true }
  view.dispatch(view.state.tr.setMeta(paginationPluginKey, meta))
}

/**
 * A factory rather than a pre-configured `Extension.create(...).configure(...)`
 * singleton: TipTap's `.configure()` deep-merges plain-object option values
 * (see `mergeDeep` in @tiptap/core), which would clone `geometryRef` into a
 * new object on every configure call — silently breaking the "mutate
 * .current, plugin sees the update" contract this relies on. Capturing it in
 * a closure instead avoids TipTap's options system entirely.
 */
export function createPaginationExtension(
  geometryRef: { current: PaginationGeometry },
  enabledRef: { current: boolean },
  onPagesChanged?: (pageCount: number, pageExtraHeights: number[], tableSplits: TableSplit[]) => void,
) {
  return Extension.create({
    name: 'pagination',

    addProseMirrorPlugins() {
      return [
        new Plugin<PaginationState>({
          key: paginationPluginKey,
          state: {
            init: () => ({ decorations: DecorationSet.empty, dirty: true }),
            apply(tr, value) {
              const meta = tr.getMeta(paginationPluginKey) as RecomputeMeta | ForceMeta | undefined
              if (meta && 'decorations' in meta) {
                return { decorations: meta.decorations, dirty: false }
              }
              if (tr.docChanged || (meta && 'forceRecompute' in meta)) {
                return { decorations: value.decorations.map(tr.mapping, tr.doc), dirty: true }
              }
              return value
            },
          },
          props: {
            decorations(state) {
              return paginationPluginKey.getState(state)?.decorations
            },
          },
          view(view) {
            let rafId: number | null = null

            const recompute = () => {
              rafId = null
              if (!enabledRef.current) {
                const meta: RecomputeMeta = { decorations: DecorationSet.empty }
                view.dispatch(view.state.tr.setMeta(paginationPluginKey, meta))
                onPagesChanged?.(1, [0], [])
                return
              }
              const { breaks, pageCount, pageExtraHeights, tableSplits } = computePageBreaks(view, geometryRef.current)
              const decorations = breaks.map((b) =>
                Decoration.widget(
                  b.pos,
                  () => {
                    const el = document.createElement('div')
                    el.className = 'page-break-spacer'
                    el.dataset[SPACER_ATTR] = 'true'
                    el.style.height = `${b.spacerPx}px`
                    return el
                  },
                  { side: -1 },
                ),
              )
              const decorationSet = DecorationSet.create(view.state.doc, decorations)
              const meta: RecomputeMeta = { decorations: decorationSet }
              view.dispatch(view.state.tr.setMeta(paginationPluginKey, meta))
              onPagesChanged?.(pageCount, pageExtraHeights, tableSplits)
            }

            const schedule = () => {
              if (rafId !== null) cancelAnimationFrame(rafId)
              rafId = requestAnimationFrame(recompute)
            }

            schedule()

            // <img> load/error events don't bubble, but ancestors DO see them
            // in the capture phase — this is what catches an image finishing
            // its (async, even for data: URIs) decode after our initial
            // measurement already ran, which otherwise leaves stale page
            // breaks with content spilling past where we calculated the
            // break should be. A ProseMirror transaction (docChanged) never
            // fires for this on its own, so without this listener a
            // late-sizing image is silently never accounted for.
            const onMediaSettled = () => schedule()
            view.dom.addEventListener('load', onMediaSettled, true)
            view.dom.addEventListener('error', onMediaSettled, true)

            return {
              update: () => {
                if (paginationPluginKey.getState(view.state)?.dirty) schedule()
              },
              destroy: () => {
                if (rafId !== null) cancelAnimationFrame(rafId)
                view.dom.removeEventListener('load', onMediaSettled, true)
                view.dom.removeEventListener('error', onMediaSettled, true)
              },
            }
          },
        }),
      ]
    },
  })
}
