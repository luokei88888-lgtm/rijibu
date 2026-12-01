
import { useEffect, type ReactNode } from 'react'

type DialogProps = {
  title: string
  children: ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function Dialog({ title, children, confirmLabel, cancelLabel = '取消', danger, onConfirm, onCancel }: DialogProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="modal-root" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onCancel} />
      <div className="modal-card">
        <h2 id="dialog-title">{title}</h2>
        {children}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={danger ? 'btn btn-danger' : 'btn btn-primary'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
