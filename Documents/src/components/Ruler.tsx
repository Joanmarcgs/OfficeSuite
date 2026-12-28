import { useCallback, useRef, useState } from 'react'
import { inchesToCm, inchesToPx, pxToInches, CM_PER_INCH } from '../lib/pageSettings'
import './Ruler.css'

interface RulerProps {
  orientation: 'horizontal' | 'vertical'
  lengthIn: number
  marginStartIn: number
  marginEndIn: number
  unit: 'in' | 'cm'
  onMarginStartChange: (valueIn: number) => void
  onMarginEndChange: (valueIn: number) => void
}

const MIN_MARGIN_IN = 0.1

export default function Ruler({
  orientation,
  lengthIn,
  marginStartIn,
  marginEndIn,
  unit,
  onMarginStartChange,
  onMarginEndChange,
}: RulerProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<'start' | 'end' | null>(null)

  const lengthPx = inchesToPx(lengthIn)
  const unitPx = unit === 'in' ? inchesToPx(1) : inchesToPx(1) / CM_PER_INCH
  const tickCount = Math.floor((unit === 'in' ? lengthIn : inchesToCm(lengthIn)) + 1e-6)

  const startDrag = useCallback(
    (handle: 'start' | 'end') => (e: React.PointerEvent) => {
      e.preventDefault()
      setDragging(handle)
      const track = trackRef.current
      if (!track) return

      const onMove = (moveEvent: PointerEvent) => {
        const rect = track.getBoundingClientRect()
        const pos = orientation === 'horizontal' ? moveEvent.clientX - rect.left : moveEvent.clientY - rect.top
        const clampedPx = Math.max(0, Math.min(lengthPx, pos))
        const fromStartIn = pxToInches(clampedPx)
        const fromEndIn = pxToInches(lengthPx - clampedPx)
        if (handle === 'start') {
          onMarginStartChange(Math.max(MIN_MARGIN_IN, Math.min(fromStartIn, lengthIn - marginEndIn - MIN_MARGIN_IN)))
        } else {
          onMarginEndChange(Math.max(MIN_MARGIN_IN, Math.min(fromEndIn, lengthIn - marginStartIn - MIN_MARGIN_IN)))
        }
      }
      const onUp = () => {
        setDragging(null)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [orientation, lengthPx, lengthIn, marginStartIn, marginEndIn, onMarginStartChange, onMarginEndChange],
  )

  const ticks = []
  for (let i = 0; i <= tickCount; i++) {
    const posPx = i * unitPx
    ticks.push(
      <div
        key={i}
        className="ruler-tick ruler-tick-major"
        style={orientation === 'horizontal' ? { left: posPx } : { top: posPx }}
      >
        {orientation === 'horizontal' && <span className="ruler-tick-label">{i}</span>}
      </div>,
    )
    if (i < tickCount) {
      for (const frac of [0.25, 0.5, 0.75]) {
        const minorPos = posPx + frac * unitPx
        ticks.push(
          <div
            key={`${i}-${frac}`}
            className="ruler-tick ruler-tick-minor"
            style={orientation === 'horizontal' ? { left: minorPos } : { top: minorPos }}
          />,
        )
      }
    }
  }

  const startPx = inchesToPx(marginStartIn)
  const endPx = inchesToPx(marginEndIn)

  return (
    <div
      className={`ruler ruler-${orientation}${dragging ? ' ruler-dragging' : ''}`}
      style={orientation === 'horizontal' ? { width: lengthPx } : { height: lengthPx }}
      ref={trackRef}
    >
      <div
        className="ruler-margin-shade"
        style={orientation === 'horizontal' ? { left: 0, width: startPx } : { top: 0, height: startPx }}
      />
      <div
        className="ruler-margin-shade"
        style={
          orientation === 'horizontal'
            ? { left: lengthPx - endPx, width: endPx }
            : { top: lengthPx - endPx, height: endPx }
        }
      />
      {ticks}
      <div
        className="ruler-handle"
        style={orientation === 'horizontal' ? { left: startPx } : { top: startPx }}
        onPointerDown={startDrag('start')}
        title={`Left/top margin: ${unit === 'in' ? marginStartIn.toFixed(2) : inchesToCm(marginStartIn).toFixed(1)}${unit}`}
      />
      <div
        className="ruler-handle"
        style={orientation === 'horizontal' ? { left: lengthPx - endPx } : { top: lengthPx - endPx }}
        onPointerDown={startDrag('end')}
        title={`Right/bottom margin: ${unit === 'in' ? marginEndIn.toFixed(2) : inchesToCm(marginEndIn).toFixed(1)}${unit}`}
      />
    </div>
  )
}
