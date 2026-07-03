import { useEffect } from 'react'

export interface ConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  action(): void
}

interface ConfirmDialogProps {
  req: ConfirmRequest
  onClose(): void
}

export function ConfirmDialog({ req, onClose }: ConfirmDialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="confirm-overlay" onClick={onClose}>
      <div
        className="confirm-card"
        role="dialog"
        aria-modal="true"
        aria-label={req.title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="confirm-title">{req.title}</h2>
        <p className="confirm-body">{req.body}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Never mind
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              req.action()
              onClose()
            }}
          >
            {req.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
