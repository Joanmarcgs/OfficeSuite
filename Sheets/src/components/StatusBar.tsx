import './StatusBar.css'

interface StatusBarProps {
  activeCellRef: string
  selectionCount: number
  selectionSum: number | null
}

export default function StatusBar({ activeCellRef, selectionCount, selectionSum }: StatusBarProps) {
  return (
    <div className="status-bar">
      <div className="status-bar-left">
        <span className="status-bar-item">{activeCellRef}</span>
      </div>
      <div className="status-bar-right">
        {selectionCount > 1 && <span className="status-bar-item">Count: {selectionCount}</span>}
        {selectionSum !== null && (
          <span className="status-bar-item">
            Sum: {selectionSum.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
        )}
      </div>
    </div>
  )
}
