import clsx from 'clsx'
import { useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import type { ChatModel } from '../../services/api/types.js'
import { switchSessionMode, useChatStore } from '../../services/chat/store.js'
import { setRpModel, useSettings } from '../../services/settings.js'
import { Modal } from '../base/Modal.js'
import { usePresence } from '../base/usePresence.js'
import pickerStyles from '../settings/Settings.module.css'
import { WheelColumn } from '../settings/WheelColumn.js'
import styles from './RpModelCapsule.module.css'

const modelOptions = [
  { value: 'deepseek-flash', label: 'settingsRpModelFlash' },
  { value: 'deepseek-v4-pro', label: 'settingsRpModelPro' },
] as const satisfies readonly { value: ChatModel; label: TranslationKey }[]

const ModelPicker = ({
  model,
  visible,
  onClose,
  onSelect,
}: {
  model: ChatModel
  visible: boolean
  onClose: () => void
  onSelect: (model: ChatModel) => void
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const [draftModel, setDraftModel] = useState<string>(model)
  const liveIndexRef = useRef(modelOptions.findIndex(({ value }) => value === model))
  const title = t('settingsRpModel')

  return (
    <Modal
      title={title}
      closable
      visible={visible}
      className={clsx(
        isMobile
          ? [pickerStyles.locationSheet, visible && pickerStyles.sheetVisible]
          : [pickerStyles.avatarModal, visible && pickerStyles.themeModalVisible]
      )}
      mainClassName={pickerStyles.locationSheetMain}
      onClose={onClose}
    >
      <div className={pickerStyles.wheelStage}>
        <div className={pickerStyles.wheelHighlight} aria-hidden="true" />
        <div className={pickerStyles.wheelColumns}>
          <WheelColumn
            ariaLabel={title}
            items={modelOptions.map(({ value, label }) => ({ value, label: t(label) }))}
            value={draftModel}
            liveIndexRef={liveIndexRef}
            onChange={setDraftModel}
          />
        </div>
      </div>
      <button
        type="button"
        className={pickerStyles.ttsSheetConfirm}
        onClick={() => {
          const selected = modelOptions[liveIndexRef.current]?.value ?? model
          if (selected !== model) {
            onSelect(selected)
          }
          onClose()
        }}
      >
        {t('confirm')}
      </button>
    </Modal>
  )
}

const ModelButton = ({
  mobile,
  collapsed,
  model,
  sessionId,
  disabled,
}: {
  mobile: boolean
  collapsed: boolean
  model: ChatModel
  sessionId: string | null
  disabled: boolean
}) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [pickerKey, setPickerKey] = useState(0)
  const presence = usePresence(open, 280)
  const label = model === 'deepseek-v4-pro' ? 'Pro' : 'Flash'

  return (
    <>
      <button
        type="button"
        className={clsx(styles.capsule, mobile && styles.mobile, collapsed && styles.collapsed)}
        aria-label={`${t('settingsRpModel')}: ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setPickerKey((key) => key + 1)
          setOpen(true)
        }}
      >
        {label}
      </button>
      {presence.mounted ? (
        <ModelPicker
          key={pickerKey}
          model={model}
          visible={presence.visible}
          onClose={() => setOpen(false)}
          onSelect={(selected) => {
            if (sessionId === null) {
              setRpModel(selected)
            } else {
              void switchSessionMode(sessionId, 'rp', selected)
            }
          }}
        />
      ) : null}
    </>
  )
}

/** 新对话使用默认模型，已有 RP 会话保留自己的模型。 */
export const RpModelCapsule = ({
  mobile = false,
  collapsed = false,
}: {
  mobile?: boolean
  collapsed?: boolean
}) => {
  const ready = useChatStore((state) => state.ready)
  const activeId = useChatStore((state) => state.activeId)
  const session = useChatStore((state) =>
    state.activeId === null ? undefined : state.sessionCache[state.activeId]
  )
  const disabled = useChatStore((state) =>
    state.importingHistory || (state.activeId !== null && Object.hasOwn(state.modeSwitching, state.activeId))
  )
  const draftMode = useSettings((state) => state.chatMode)
  const defaultRpModel = useSettings((state) => state.rpModel)
  const mode = activeId === null ? draftMode : session?.mode
  return ready && mode === 'rp' ? (
    <ModelButton
      key={activeId ?? 'new'}
      mobile={mobile}
      collapsed={collapsed}
      model={session?.rpModel ?? defaultRpModel}
      sessionId={activeId}
      disabled={disabled}
    />
  ) : null
}
