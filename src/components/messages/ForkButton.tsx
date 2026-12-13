import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { nextForkName } from '../../services/chat/branches.js'
import { isMemorySession } from '../../services/chat/memoryModel.js'
import { forkSession, useChatStore } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { usePresence } from '../base/usePresence.js'
import styles from './AssistantMessage.module.css'

export const ForkButton = ({
  sessionId,
  replyId,
  disabled,
}: {
  sessionId: string
  replyId: string
  disabled: boolean
}) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const { mounted, visible } = usePresence(open, 220)
  const state = mounted ? useChatStore.getState() : undefined
  const source = state?.sessionCache[sessionId]
  const close = () => {
    if (!pending) {
      setOpen(false)
    }
  }
  const confirm = async () => {
    if (pending) {
      return
    }
    setPending(true)
    if (!(await forkSession(sessionId, replyId))) {
      showToast({ key: 'forkFailed', type: 'error' })
    }
    setPending(false)
    setOpen(false)
  }
  return (
    <>
      <IconButton
        icon={
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          >
            <circle cx="3.5" cy="3" r="1.75" />
            <circle cx="3.5" cy="13" r="1.75" />
            <circle cx="12.5" cy="3" r="1.75" />
            <path d="M3.5 4.75v6.5M12.5 4.75c0 5-9 1.5-9 6.5" />
          </svg>
        }
        tooltip={t('forkChat')}
        tooltipPlacement="bottom"
        aria-haspopup="dialog"
        disabled={disabled || pending}
        onClick={() => setOpen(true)}
      />
      {source && state && (
        <Modal
          title={t('forkChat')}
          visible={visible}
          onClose={close}
          footer={
            <>
              <Button variant="outlined" disabled={pending} onClick={close}>
                {t('cancel')}
              </Button>
              <Button disabled={pending || disabled} onClick={() => void confirm()}>
                {t('forkConfirm')}
              </Button>
            </>
          }
        >
          <div className={styles.forkTitle}>
            {nextForkName(source, state.sessions, t('untitledChat')).title}
          </div>
          <div>{t('forkDescription')}</div>
          {__BETA__ && isMemorySession(source) && (
            <div className={styles.forkMemory}>{t('forkMemory')}</div>
          )}
        </Modal>
      )}
    </>
  )
}
