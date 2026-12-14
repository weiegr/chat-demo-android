import { create } from 'zustand'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'

type Approval = { text: string; finish: (approved: boolean) => void }
const useApprovals = create<{ queue: Approval[] }>(() => ({ queue: [] }))

export const confirmDocuments = (text: string, signal: AbortSignal) =>
  new Promise<boolean>((resolve) => {
    signal.throwIfAborted()
    const abort = () => finish(false)
    const finish = (approved: boolean) => {
      signal.removeEventListener('abort', abort)
      useApprovals.setState(({ queue }) => ({
        queue: queue.filter((item) => item.finish !== finish),
      }))
      resolve(approved)
    }
    signal.addEventListener('abort', abort, { once: true })
    useApprovals.setState(({ queue }) => ({ queue: [...queue, { text, finish }] }))
  })

export const DocumentApproval = () => {
  const t = useTranslate()
  const first = useApprovals(({ queue }) => queue[0])
  if (!first) {
    return null
  }
  return (
    <Modal
      title={t('documentLimitTitle')}
      onClose={() => first.finish(false)}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <Button size="m" variant="outlined" onClick={() => first.finish(false)}>
            {t('cancel')}
          </Button>
          <Button size="m" variant="primary" onClick={() => first.finish(true)}>
            {t('confirm')}
          </Button>
        </div>
      }
    >
      <div
        style={{
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          maxHeight: '50vh',
          overflowY: 'auto',
        }}
      >
        {first.text}
      </div>
    </Modal>
  )
}
