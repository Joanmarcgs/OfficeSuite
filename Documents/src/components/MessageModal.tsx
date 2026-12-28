import './MessageModal.css'

interface MessageModalProps {
  title: string
  message: string
  onClose: () => void
}

/** A minimal single-message dialog — for short informational pop-ups (e.g.
 *  "not implemented yet") that don't warrant a bespoke modal component. */
export default function MessageModal({ title, message, onClose }: MessageModalProps) {
  return (
    <div className="message-modal-overlay" onClick={onClose}>
      <div className="message-modal" onClick={(e) => e.stopPropagation()}>
        <div className="message-modal-header">
          <h2>{title}</h2>
          <button type="button" className="message-modal-close" onClick={onClose} title="Close" aria-label="Close">
            ×
          </button>
        </div>
        <p>{message}</p>
      </div>
    </div>
  )
}
