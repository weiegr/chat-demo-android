import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import type { ReplyStatus } from '../../services/chat/types.js'
import { IMAGE_PROVIDER_LABELS } from '../../services/image/models.js'
import { IMAGE_GENERATION_PHASES, type ImageGenerationTrace } from '../../services/image/trace.js'
import {
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconImageOutline16,
  IconWarningOutline16,
} from '../base/icons.js'
import styles from './ImageGenerationProgress.module.css'

const phaseLabels = {
  checking: 'imageTraceChecking',
  planning: 'imageTracePlanning',
  preparing: 'imageTracePreparing',
  requesting: 'imageTraceRequesting',
  receiving: 'imageTraceReceiving',
} satisfies Record<ImageGenerationTrace['phase'], TranslationKey>

const selectionLabels = {
  explicit: 'imageTraceSelectionExplicit',
  configured: 'imageTraceSelectionConfigured',
  planner: 'imageTraceSelectionPlanner',
  default: 'imageTraceSelectionDefault',
} satisfies Record<NonNullable<ImageGenerationTrace['target']>['selection'], TranslationKey>

export const ImageGenerationProgress = ({
  trace,
  status,
}: {
  trace: ImageGenerationTrace
  status: ReplyStatus
}) => {
  const t = useTranslate()
  const { phase, target, prompt, references, endpoint, httpStatus, chatFallback } = trace
  const done = chatFallback || status === 'done'
  const running = !chatFallback && (status === 'pending' || status === 'streaming')
  const failed = !chatFallback && status === 'error'
  const stopped = !chatFallback && !done && !running && !failed
  const [open, setOpen] = useState(running)
  const [userToggled, setUserToggled] = useState(false)
  const prevRunningRef = useRef(running)

  // 生成中自动展开实时展示时间线，完成后若用户未手动操作则自动收起以突出成品图
  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = running
    if (!wasRunning && running) {
      setUserToggled(false)
      setOpen(true)
    } else if (wasRunning && !running && done && !userToggled) {
      setOpen(false)
    }
  }, [running, done, userToggled])

  const phaseLabel = t(phaseLabels[phase])
  const titleText = chatFallback
    ? t('imageTraceChatFallback')
    : done
      ? t('imageTraceDone')
      : running
        ? t('imageTraceActive', { step: phaseLabel })
        : t(failed ? 'imageTraceFailed' : 'imageTraceStopped', { step: phaseLabel })

  const phaseIndex = IMAGE_GENERATION_PHASES.indexOf(phase)
  const reachedPhases = IMAGE_GENERATION_PHASES.slice(0, phaseIndex + 1)
  const lastPhase = reachedPhases.at(-1) ?? phase
  const hasPhase = (step: ImageGenerationTrace['phase']) => reachedPhases.includes(step)
  const dispatched = phase === 'requesting' || phase === 'receiving'
  const referenceSources = references
    ? [
        ...(references.attachments > 0
          ? [t('imageTraceAttachments', { count: references.attachments })]
          : []),
        ...(references.previous ? [t('imageTracePreviousImage')] : []),
      ]
    : undefined

  // 将过程元数据归属到对应时间线步骤；若在到达该步骤前已提前产出或中断，则附在最后已达步骤避免遗漏
  const promptStep = hasPhase('planning') ? 'planning' : lastPhase
  const requestMetaStep = hasPhase('preparing') ? 'preparing' : lastPhase
  const endpointStep = hasPhase('requesting') ? 'requesting' : lastPhase
  const responseStep = hasPhase('receiving') ? 'receiving' : lastPhase

  const toggleOpen = () => {
    setUserToggled(true)
    setOpen((value) => !value)
  }

  return (
    <div className={styles.area} data-image-phase={phase}>
      <button
        type="button"
        className={styles.title}
        aria-expanded={open}
        aria-label={`${t('imageTraceTitle')}：${titleText}`}
        onClick={toggleOpen}
      >
        <span
          className={clsx(
            styles.titleIcon,
            failed && styles.failedIcon,
            (stopped || chatFallback) && styles.stoppedIcon
          )}
          aria-hidden="true"
        >
          {failed ? <IconWarningOutline16 /> : <IconImageOutline16 />}
        </span>
        <span className={clsx(styles.titleText, running && styles.shimmer)} role="status">
          {titleText}
        </span>
        <span className={styles.chevron} aria-hidden="true">
          {open ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
        </span>
      </button>

      <div
        className={clsx(styles.stepsCollapse, !open && styles.stepsCollapsed)}
        aria-hidden={!open}
      >
        <ol className={styles.steps}>
          {reachedPhases.map((step, index) => {
            const isCurrent = step === phase
            const stepActive = running && isCurrent
            const stepFailed = failed && isCurrent
            const isLast = index === reachedPhases.length - 1 && !chatFallback
            const showTarget = Boolean(target) && step === requestMetaStep
            const showReferences = Boolean(referenceSources) && step === requestMetaStep
            const showEndpoint = Boolean(endpoint) && step === endpointStep
            const showHttpStatus = httpStatus !== undefined && step === responseStep
            const showPrompt = Boolean(prompt) && step === promptStep
            const stepLabel = t(phaseLabels[step])

            return (
              <li
                key={step}
                className={clsx(styles.step, !isLast && styles.withLine)}
                aria-current={stepActive ? 'step' : undefined}
              >
                {stepFailed ? (
                  <span className={clsx(styles.marker, styles.failedMarker)} aria-hidden="true">
                    <IconWarningOutline16 />
                  </span>
                ) : (
                  <span className={styles.marker} aria-hidden="true">
                    <span className={clsx(styles.dotInner, !stepActive && styles.inactive)} />
                  </span>
                )}

                <div className={styles.stepBody}>
                  <span className={clsx(styles.intro, stepActive && styles.shimmer)}>
                    {stepActive ? t('imageTraceActive', { step: stepLabel }) : stepLabel}
                  </span>

                  {showTarget && target ? (
                    <>
                      <span className={styles.chip} title={t('imageProviderLabel')}>
                        <span className={styles.chipText}>
                          {t(IMAGE_PROVIDER_LABELS[target.provider])}
                        </span>
                      </span>
                      <span
                        className={clsx(styles.chip, styles.codeChip)}
                        title={`${t('imageGatewayModelId')}: ${target.model}`}
                      >
                        <span className={styles.chipText}>{target.model}</span>
                      </span>
                      <span className={styles.chip} title={t('imageTraceSelection')}>
                        <span className={styles.chipText}>
                          {t(selectionLabels[target.selection])}
                        </span>
                      </span>
                      {target.provider === 'custom' ? (
                        <span className={styles.chip} title={t('imageGatewayProtocol')}>
                          <span className={styles.chipText}>
                            {t(
                              target.protocol === 'qwen'
                                ? 'imageGatewayDashScope'
                                : target.protocol === 'openai'
                                  ? 'imageGatewayOpenAI'
                                  : IMAGE_PROVIDER_LABELS[target.protocol]
                            )}
                          </span>
                        </span>
                      ) : null}
                    </>
                  ) : null}

                  {showReferences && referenceSources ? (
                    <span
                      className={styles.chip}
                      title={t(dispatched ? 'imageTraceReferences' : 'imageTracePlannedReferences')}
                    >
                      <span className={styles.chipText}>
                        {referenceSources.join(' · ') || t('imageTraceNoReferences')}
                      </span>
                    </span>
                  ) : null}

                  {showEndpoint && endpoint ? (
                    <span
                      className={clsx(styles.chip, styles.codeChip)}
                      title={`${t('imageTraceEndpoint')}: POST ${endpoint}`}
                    >
                      <span className={styles.chipText}>{`POST ${endpoint}`}</span>
                    </span>
                  ) : null}

                  {showHttpStatus && httpStatus !== undefined ? (
                    <span
                      className={clsx(
                        styles.chip,
                        styles.codeChip,
                        httpStatus >= 400 && styles.chipFailed
                      )}
                      title={t('imageTraceResponse')}
                    >
                      <span className={styles.chipText}>{`HTTP ${httpStatus}`}</span>
                    </span>
                  ) : null}

                  {showPrompt && prompt ? (
                    <div className={styles.promptBlock}>
                      <span className={styles.promptLabel}>
                        {t(dispatched ? 'imageTracePrompt' : 'imageTracePlannedPrompt')}
                      </span>
                      <span className={styles.promptText}>{prompt}</span>
                    </div>
                  ) : null}
                </div>
              </li>
            )
          })}

          {chatFallback ? (
            <li className={styles.step}>
              <span className={styles.marker} aria-hidden="true">
                <span className={clsx(styles.dotInner, styles.inactive)} />
              </span>
              <div className={styles.stepBody}>
                <span className={styles.intro}>{t('imageTraceChatFallback')}</span>
              </div>
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  )
}

/** 缺少细粒度进度追踪时的生图兜底状态行，视觉与时间线标题保持一致 */
export const ImageGenerationFallback = ({ streaming }: { streaming: boolean }) => {
  const t = useTranslate()
  return (
    <div className={styles.area}>
      <div className={clsx(styles.title, styles.staticTitle)}>
        <span
          className={clsx(styles.titleIcon, !streaming && styles.stoppedIcon)}
          aria-hidden="true"
        >
          <IconImageOutline16 />
        </span>
        <span className={clsx(styles.titleText, streaming && styles.shimmer)} role="status">
          {t(streaming ? 'imageGenerationPending' : 'imageGenerationStopped')}
        </span>
      </div>
    </div>
  )
}
