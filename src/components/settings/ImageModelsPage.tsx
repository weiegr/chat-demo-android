import clsx from 'clsx'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  imageGatewayMode,
  initializeImageGateway,
  setImageGatewayMode,
  useImageGateway,
  type ImageConnectionMode,
} from '../../services/image/gateway.js'
import { initializeImageKeys, setImageKey, useImageKeys } from '../../services/image/keys.js'
import {
  availableImageProviders,
  BUILTIN_IMAGE_PROVIDERS,
  IMAGE_PROVIDER_LABELS,
  type BuiltinImageProvider,
} from '../../services/image/models.js'
import { Button } from '../base/Button.js'
import { IconChevronRightOutline14 } from '../base/icons.js'
import { Select } from '../base/Select.js'
import { ImageGatewaySettings } from './ImageGatewaySettings.js'
import settingsStyles from './Settings.module.css'
import styles from './ImageModelsPage.module.css'

export const ImageModelsPage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const inputId = useId()
  const [provider, setProvider] = useState<BuiltinImageProvider>('ark')
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  const [animateConfigured, setAnimateConfigured] = useState(false)
  const [pending, setPending] = useState<'save' | 'clear' | null>(null)
  const [modePending, setModePending] = useState(false)
  const [modeFailed, setModeFailed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [cleared, setCleared] = useState(false)
  const saving = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const credential = useImageKeys((state) => state[provider])
  const loading = credential.mode === 'loading'
  const loadFailed = credential.mode === 'error'
  const hasKey = Boolean(credential.apiKey)
  const collapsed = !loading && hasKey && !editing
  const expanded = !loading && (!hasKey || editing)
  const gatewayMode = useImageGateway((state) => imageGatewayMode(provider, state))
  const gatewayLoading = useImageGateway((state) => state.mode === 'loading')
  const providerAvailable = availableImageProviders().includes(provider)

  useEffect(() => {
    void initializeImageKeys()
    void initializeImageGateway()
  }, [])

  const update = async (apiKey: string | null) => {
    if (saving.current || loading) {
      return
    }
    saving.current = true
    setPending(apiKey ? 'save' : 'clear')
    setFailed(false)
    setCleared(false)
    try {
      await setImageKey(provider, apiKey)
      setAnimateConfigured(true)
      setValue('')
      setEditing(false)
      setCleared(apiKey === null)
      if (apiKey !== null) {
        inputRef.current?.blur()
      }
    } catch {
      setFailed(true)
    } finally {
      saving.current = false
      setPending(null)
    }
  }

  const changeMode = async (next: ImageConnectionMode) => {
    if (next === gatewayMode || modePending) {
      return
    }
    setModePending(true)
    setModeFailed(false)
    try {
      await setImageGatewayMode(provider, next)
    } catch {
      setModeFailed(true)
    } finally {
      setModePending(false)
    }
  }

  const openEditor = () => {
    if (pending !== null) {
      return
    }
    setAnimateConfigured(true)
    setValue('')
    setFailed(false)
    setCleared(false)
    setEditing(true)
    if (!isMobile) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  const cancelEditor = () => {
    if (pending !== null) {
      return
    }
    setAnimateConfigured(true)
    setValue('')
    setFailed(false)
    setCleared(false)
    setEditing(false)
    inputRef.current?.blur()
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!expanded) {
      return
    }
    const trimmed = value.trim()
    if (trimmed) {
      void update(trimmed)
    }
  }

  const editorStatusText = failed
    ? t('apiKeyStorageWriteFailed')
    : loadFailed
      ? t('apiKeyStorageReadFailed')
      : cleared
        ? t('imageKeyCleared')
        : null

  const formNode = (
    <form className={clsx(styles.form, isMobile && styles.mobileForm)} onSubmit={submit}>
      <div className={styles.provider}>
        <span className={clsx(settingsStyles.label, styles.rowLabel)}>
          {t('imageProviderLabel')}
        </span>
        <Select
          value={provider}
          ariaLabel={t('imageProviderLabel')}
          options={BUILTIN_IMAGE_PROVIDERS.map((item) => ({
            value: item,
            label: t(IMAGE_PROVIDER_LABELS[item]),
          }))}
          disabled={pending !== null}
          onChange={(next) => {
            if (next === provider) {
              return
            }
            setAnimateConfigured(true)
            setProvider(next)
            setEditing(false)
            setValue('')
            setFailed(false)
            setCleared(false)
            setModeFailed(false)
            inputRef.current?.blur()
          }}
        />
      </div>

      <div className={styles.provider}>
        <span className={clsx(settingsStyles.label, styles.rowLabel)}>
          {t('imageConnectionMode')}
        </span>
        <Select
          value={gatewayMode}
          ariaLabel={t('imageConnectionMode')}
          options={[
            { value: 'official', label: t('imageConnectionOfficial') },
            { value: 'gateway', label: t('imageConnectionGateway') },
          ]}
          disabled={pending !== null || modePending || gatewayLoading}
          onChange={(next) => void changeMode(next === 'gateway' ? 'gateway' : 'official')}
        />
      </div>

      {modeFailed ? (
        <div className={clsx(styles.status, settingsStyles.error)} role="alert">
          {t('apiKeyStorageWriteFailed')}
        </div>
      ) : null}

      {gatewayMode === 'official' &&
        (providerAvailable ? (
        <div className={styles.keySection}>
          <div
            className={clsx(
              styles.keyHeader,
              collapsed && pending === null && styles.keyHeaderInteractive,
              isMobile && styles.mobileKeyHeader
            )}
          >
            {collapsed ? (
              <button
                type="button"
                className={styles.keyHeaderHit}
                aria-label={t('apiKeyEdit')}
                aria-expanded={false}
                disabled={pending !== null}
                onClick={openEditor}
              />
            ) : null}

            <label
              htmlFor={expanded ? inputId : undefined}
              className={clsx(
                settingsStyles.label,
                styles.rowLabel,
                collapsed && styles.rowLabelPassThrough
              )}
            >
              {t('apiKeyLabel')}
            </label>

            {loading ? (
              <span className={styles.loadingText} role="status">
                {t('apiKeyStorageLoading')}
              </span>
            ) : collapsed ? (
              <span
                className={clsx(
                  styles.configuredRight,
                  animateConfigured && styles.configuredRightAnimated
                )}
              >
                <span className={styles.configuredValue}>
                  {t(credential.mode === 'temporary' ? 'apiKeyStatusTemporary' : 'apiKeyStatusSet')}
                </span>
                <IconChevronRightOutline14 />
              </span>
            ) : editing && hasKey ? (
              <button
                type="button"
                className={styles.cancelButton}
                disabled={pending !== null}
                onClick={cancelEditor}
              >
                {t('cancel')}
              </button>
            ) : null}
          </div>

          {collapsed && credential.mode === 'temporary' ? (
            <div className={clsx(styles.temporaryHint, isMobile && styles.mobileTemporaryHint)}>
              {t('apiKeyStorageTemporary')}
            </div>
          ) : null}

          <div
            className={clsx(styles.editorCollapse, expanded && styles.editorCollapseOpen)}
            aria-hidden={!expanded}
          >
            <div className={styles.editorCollapseClip}>
              <div className={styles.editorBody}>
                <input
                  ref={inputRef}
                  id={inputId}
                  type="password"
                  className={styles.input}
                  aria-label={t('apiKeyLabel')}
                  placeholder={t('apiKeyPlaceholder')}
                  value={value}
                  tabIndex={expanded ? undefined : -1}
                  disabled={!expanded || pending !== null}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setValue(event.target.value)}
                />

                {editorStatusText ? (
                  <div
                    className={clsx(styles.status, (failed || loadFailed) && settingsStyles.error)}
                    aria-live="polite"
                  >
                    {editorStatusText}
                  </div>
                ) : null}

                <div className={styles.actions}>
                  {hasKey || loadFailed ? (
                    <Button
                      type="button"
                      variant="outlined"
                      size="m"
                      tabIndex={expanded ? undefined : -1}
                      disabled={!expanded || pending !== null}
                      onClick={() => void update(null)}
                    >
                      {t('apiKeyClear')}
                    </Button>
                  ) : null}
                  <Button
                    type="submit"
                    variant="primary"
                    size="m"
                    tabIndex={expanded ? undefined : -1}
                    disabled={!expanded || pending !== null || !value.trim()}
                  >
                    {t(pending === 'save' ? 'imageKeySaving' : 'imageKeySave')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
        ) : (
          <div className={styles.status} role="status">
            {t('imageGenerationAndroidOnly')}
          </div>
        ))}
    </form>
  )

  const content = (
    <>
      {formNode}
      {gatewayMode === 'gateway' ? (
        <>
          <div className={clsx(styles.temporaryHint, isMobile && styles.mobileTemporaryHint)}>
            {t('imageGatewayModeHint')}
          </div>
          <ImageGatewaySettings provider={provider} />
        </>
      ) : null}
    </>
  )
  if (isMobile) {
    return (
      <div className={clsx(settingsStyles.content, settingsStyles.mobileLocationContent)}>
        <div className={settingsStyles.mobileCard}>{content}</div>
      </div>
    )
  }

  return <div className={settingsStyles.desktopSubScroll}>{content}</div>
}
