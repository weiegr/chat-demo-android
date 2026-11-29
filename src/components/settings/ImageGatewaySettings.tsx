import clsx from 'clsx'
import { useState, type FormEvent } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  normalizeImageGatewayUrl,
  parseImageGatewayModelIds,
  setImageGateway,
  useImageGateway,
  type ImageGateway,
} from '../../services/image/gateway.js'
import type { BuiltinImageProvider } from '../../services/image/models.js'
import { Button } from '../base/Button.js'
import { Switch } from '../base/Switch.js'
import styles from './ImageModelsPage.module.css'
import settingsStyles from './Settings.module.css'

const protocolLabels = {
  openai: 'imageGatewayOpenAI',
  ark: 'imageProviderArk',
  qwen: 'imageGatewayDashScope',
  agnes: 'imageProviderAgnes',
} satisfies Record<BuiltinImageProvider, TranslationKey>

const protocolPaths = { openai: '/v1', ark: '/api/v3', qwen: '/api/v1', agnes: '/v1' }

const ImageGatewayForm = ({
  provider,
  gateway,
  isDefault,
}: {
  provider: BuiltinImageProvider
  gateway?: ImageGateway
  isDefault: boolean
}) => {
  const t = useTranslate()
  const mode = useImageGateway((state) => state.mode)
  const [baseUrlDraft, setBaseUrl] = useState<string>()
  const [modelsDraft, setModels] = useState<string>()
  const [apiKey, setApiKey] = useState('')
  const [defaultDraft, setUseAsDefault] = useState<boolean>()
  const [pending, setPending] = useState(false)
  const [keyMissing, setKeyMissing] = useState(false)
  const [feedback, setFeedback] = useState<{ key: TranslationKey; error?: boolean }>()
  const baseUrl = baseUrlDraft ?? gateway?.baseUrl ?? ''
  const models = modelsDraft ?? gateway?.modelIds.join(', ') ?? ''
  const useAsDefault = defaultDraft ?? isDefault
  const normalizedUrl = normalizeImageGatewayUrl(baseUrl)
  const keptKey = gateway && gateway.baseUrl === normalizedUrl ? gateway.apiKey : null

  const update = async (next: ImageGateway | null) => {
    setPending(true)
    setFeedback(undefined)
    try {
      await setImageGateway(provider, next, useAsDefault)
      setBaseUrl(undefined)
      setModels(undefined)
      setApiKey('')
      setUseAsDefault(undefined)
      setFeedback({ key: next ? 'imageGatewaySaved' : 'imageGatewayCleared' })
    } catch {
      setFeedback({ key: 'apiKeyStorageWriteFailed', error: true })
    } finally {
      setPending(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending) {
      return
    }
    const modelIds =
      modelsDraft === undefined && gateway ? gateway.modelIds : parseImageGatewayModelIds(models)
    if (!normalizedUrl || !modelIds) {
      setFeedback({ key: 'imageGatewayInvalidConfig', error: true })
      return
    }
    // 自定义网关始终需要鉴权；已有同地址配置时可留空沿用，换地址后必须重新填写。
    if (!apiKey.trim() && !keptKey) {
      setKeyMissing(true)
      return
    }
    void update({
      baseUrl: normalizedUrl,
      modelIds,
      apiKey: apiKey.trim() || keptKey,
    })
  }

  const status =
    feedback ?? (mode === 'error' ? { key: 'apiKeyStorageReadFailed', error: true } : undefined)
  const protocolLabel = t('imageGatewayProtocol')
  const defaultLabel = t('imageGatewayDefault')
  return (
    <form className={styles.gatewayForm} onSubmit={submit}>
      <div className={styles.gatewayRow}>
        <span className={settingsStyles.label}>{protocolLabel}</span>
        <span className={styles.protocolValue}>{t(protocolLabels[provider])}</span>
      </div>
      <label className={styles.gatewayField}>
        <span className={settingsStyles.label}>{t('imageGatewayBaseUrl')}</span>
        <input
          className={styles.input}
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={`https://example.com${protocolPaths[provider]}`}
          value={baseUrl}
          disabled={pending}
          onChange={(event) => {
            setBaseUrl(event.target.value)
            setApiKey('')
            setKeyMissing(false)
            setFeedback(undefined)
          }}
        />
      </label>
      <label className={styles.gatewayField}>
        <span className={settingsStyles.label}>{t('imageGatewayModelIds')}</span>
        <input
          className={styles.input}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('imageGatewayModelIdsPlaceholder')}
          value={models}
          disabled={pending}
          onChange={(event) => {
            setModels(event.target.value)
            setFeedback(undefined)
          }}
        />
      </label>
      <label className={styles.gatewayField}>
        <span className={settingsStyles.label}>{t('imageGatewayKey')}</span>
        <input
          className={styles.input}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={t(keptKey ? 'imageGatewayKeepKey' : 'apiKeyPlaceholder')}
          value={apiKey}
          disabled={pending}
          aria-required={!keptKey}
          aria-invalid={keyMissing || undefined}
          onChange={(event) => {
            setApiKey(event.target.value)
            setKeyMissing(false)
          }}
        />
        {keyMissing && (
          <span className={clsx(styles.status, settingsStyles.error)} role="alert">
            {t('imageGatewayKeyRequired')}
          </span>
        )}
      </label>
      <div className={styles.gatewayRow}>
        <span className={settingsStyles.label}>{defaultLabel}</span>
        <Switch
          checked={useAsDefault}
          ariaLabel={defaultLabel}
          onChange={setUseAsDefault}
          disabled={pending}
        />
      </div>
      {status && (
        <div className={clsx(styles.status, status.error && settingsStyles.error)} role="status">
          {t(status.key)}
        </div>
      )}
      {mode === 'temporary' && gateway && (
        <div className={styles.status}>{t('imageGatewayTemporary')}</div>
      )}
      <div className={styles.actions}>
        {(gateway || mode === 'error') && (
          <Button
            type="button"
            variant="outlined"
            size="m"
            disabled={pending}
            onClick={() => void update(null)}
          >
            {t('imageGatewayClear')}
          </Button>
        )}
        <Button type="submit" size="m" disabled={pending || !baseUrl.trim() || !models.trim()}>
          {t(pending ? 'imageKeySaving' : 'imageGatewaySave')}
        </Button>
      </div>
    </form>
  )
}

export const ImageGatewaySettings = ({ provider }: { provider: BuiltinImageProvider }) => {
  const t = useTranslate()
  const gateway = useImageGateway((state) => state.gateways[provider])
  const isDefault = useImageGateway((state) => state.defaultProvider === provider)
  const mode = useImageGateway((state) => state.mode)
  if (mode === 'loading') {
    return (
      <div className={styles.status} role="status">
        {t('apiKeyStorageLoading')}
      </div>
    )
  }
  return (
    <ImageGatewayForm
      key={provider}
      provider={provider}
      gateway={gateway}
      isDefault={isDefault}
    />
  )
}
