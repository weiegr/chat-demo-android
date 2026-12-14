import { BillingIcon, openBilling } from '../billing/billingState.js'
import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useMemo } from 'react'
import {
  IconCheckOutline16,
  IconEditOutline16,
  IconRefreshOutline16,
  IconWarningOutline16,
} from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { canContinueReply, canEditReply } from '../../services/chat/reply.js'
import {
  continueReply,
  regenerateReply,
  switchSessionMode,
  useChatStore,
} from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import {
  IMAGE_GENERATION_TOOL,
  type AssistantMessage as AssistantMessageType,
} from '../../services/chat/types.js'
import { WRITING_LENGTH_ATTEMPTS, writingLengthUnitKey } from '../../services/chat/writingLength.js'
import { openSettingsPage } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { Button } from '../base/Button.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import { CopyButton } from './CopyButton.js'
import { EditReplyButton } from './EditReplyButton.js'
import { ForkButton } from './ForkButton.js'
import { CloudImageCard, GeneratedImageCard } from './GeneratedImageCard.js'
import { ImageGenerationFallback, ImageGenerationProgress } from './ImageGenerationProgress.js'
import { ReplyArea } from './ReplyArea.js'
import { useUserEdit } from './userEditState.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './AssistantMessage.module.css'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

const AssistantMessageBottom = memo(function AssistantMessageBottom({
  sessionId,
  message,
  isLast,
  copyText,
  responseText,
  editText,
  refused,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  copyText?: string
  responseText: string
  editText: string
  refused: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const busy = useChatStore(
    (state) =>
      Object.hasOwn(state.streaming, sessionId) || Object.hasOwn(state.modeSwitching, sessionId)
  )
  return (
    <div className={styles.bottom}>
      <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
      {message.edited && <span className={styles.edited}>{t('editedReply')}</span>}
      <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
        {copyText ? <CopyButton text={copyText} /> : null}
        {responseText && !refused ? (
          <ReadAloudButton messageId={message.id} text={responseText} />
        ) : null}
        {canEditReply(message, editText) && (
          <EditReplyButton
            sessionId={sessionId}
            replyId={message.id}
            text={editText}
            disabled={busy}
          />
        )}
        {!message.edited && (
          <IconButton
            icon={<BillingIcon />}
            tooltip={t('billTitle')}
            tooltipPlacement="bottom"
            aria-haspopup="dialog"
            onClick={() => openBilling(sessionId, message.id)}
          />
        )}
        <ForkButton sessionId={sessionId} replyId={message.id} disabled={busy} />
        <IconButton
          className={styles.regenerateButton}
          icon={<IconRefreshOutline16 />}
          tooltip={t('regenerate')}
          tooltipPlacement="bottom"
          disabled={busy || refused}
          onClick={() => {
            stopReadAloud()
            regenerateReply(sessionId, message.id)
          }}
        />
      </div>
      {isLast && canContinueReply(message) ? (
        <Button
          variant="outlined"
          size="s"
          className={styles.continueButton}
          disabled={busy}
          onClick={() => {
            stopReadAloud()
            continueReply(sessionId, message.id)
          }}
        >
          {t('continueGenerating')}
        </Button>
      ) : null}
    </div>
  )
})

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message,
  isLast,
  streaming,
  readOnly,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  readOnly: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const toolRenderHtmlEnabled = useSettings((state) => state.toolRenderHtmlEnabled)
  const sessionMode = useChatStore((state) => state.sessionCache[sessionId]?.mode ?? 'fast')
  const compacting = useChatStore(
    (state) => streaming && state.rpCompacting[sessionId] === message.id
  )
  const view = useReplyView(message, streaming)
  const summaryEntry = `${message.id}-summary`
  const summaryActive = useSearchPanel((state) => state.entry === summaryEntry)
  const notice = streaming ? null : describeReply(message, sessionMode)
  // 安全拒绝：已下发的思考与正文按协议丢弃，只显示模板答复。
  const refused = message.stopReason === 'refusal'
  const answer = refused ? null : view.answer
  const length = message.writingLength
  const verifiedWriting =
    length && message.status === 'done' && length.actual === length.target && !refused
  let writingStatus: string | undefined
  if (length) {
    const amount = t('writingLengthAmount', {
      target: length.target,
      unit: t(writingLengthUnitKey[length.unit]),
    })
    if (streaming) {
      writingStatus =
        length.actual === undefined
          ? t('writingLengthGenerating', { amount })
          : t('writingLengthRevising', {
              amount,
              actual: length.actual,
              attempt: length.attempt - 1,
              limit: WRITING_LENGTH_ATTEMPTS - 1,
            })
    } else if (verifiedWriting) {
      writingStatus = t('writingLengthVerified', { amount })
    } else if (message.status === 'stopped') {
      writingStatus = t('writingLengthStopped')
    }
  }
  const isEditing = useUserEdit(
    (state) =>
      !readOnly &&
      state.active?.kind === 'assistant' &&
      state.active.sessionId === sessionId &&
      state.active.messageId === message.id
  )
  const editText = answer?.text ?? ''
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const copyText = responseText || notice?.text
  const imageTurn =
    (!!message.imageGeneration && !message.imageGeneration.chatFallback) ||
    message.blocks.some(
      (block) => block.type === 'tool_use' && block.name === IMAGE_GENERATION_TOOL
    )
  const cloudImages = useMemo(
    () =>
      message.blocks.flatMap((block) =>
        block.type === 'client_tool_result' &&
        block.status === 'done' &&
        !block.is_error &&
        block.cloudImage
          ? [block.cloudImage]
          : []
      ),
    [message.blocks]
  )
  const stoppedCompression =
    message.mode === 'rp' &&
    message.status === 'stopped' &&
    !message.prefix &&
    !message.blocks.length
  const waiting =
    streaming &&
    !imageTurn &&
    !length &&
    view.steps.length === 0 &&
    !view.answer &&
    !message.thinking
  return (
    <div
      className={styles.message}
      data-message-id={message.id}
      data-editing={isEditing ? 'true' : undefined}
    >
      {!refused && message.imageGeneration ? (
        <ImageGenerationProgress trace={message.imageGeneration} status={message.status} />
      ) : !refused && imageTurn && (streaming || message.status === 'stopped') ? (
        <ImageGenerationFallback streaming={streaming} />
      ) : null}
      {refused || (compacting && !answer) ? null : (
        <ReplyArea
          message={message}
          view={view}
          streaming={streaming}
          hasResponse={!!responseText}
        />
      )}
      {writingStatus ? (
        <div className={styles.writingStatus} role="status">
          {verifiedWriting ? <IconCheckOutline16 /> : <IconEditOutline16 />}
          {writingStatus}
        </div>
      ) : null}
      {answer ? (
        <div className={clsx(isEditing && styles.editingTarget)}>
          {verifiedWriting ? (
            <div
              data-select-scope="assistant"
              className={clsx('ds-assistant-message-main-content ds-markdown', styles.writingBody)}
            >
              {answer.text}
            </div>
          ) : (
            <Markdown
              className="ds-assistant-message-main-content"
              content={answer.markdown}
              loading={streaming}
              cacheKey={message.id}
              disableLink={false}
              sources={view.sources}
              renderHtml={toolRenderHtmlEnabled}
              selectScope="assistant"
            />
          )}
        </div>
      ) : null}
      {!refused && view.finalImages.length > 0
        ? view.finalImages.map((image) => (
            <GeneratedImageCard key={image.id} dataUrl={image.dataUrl} title={image.title} large />
          ))
        : null}
      {!refused
        ? cloudImages.map((image) => (
            <CloudImageCard key={image.fileId} image={image} sessionId={sessionId} />
          ))
        : null}
      {compacting || stoppedCompression ? (
        <div className={clsx(styles.waiting, styles.compactingStatus)} role="status">
          {t(stoppedCompression ? 'messageThinkStopped' : 'rpCompacting')}
        </div>
      ) : waiting ? (
        <div className={styles.waiting}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
        </div>
      ) : null}
      {notice?.presentation === 'response' ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={notice.text}
          loading={false}
          cacheKey={`${message.id}-template`}
          disableLink={false}
          selectScope="notice"
        />
      ) : notice ? (
        <div className={styles.notice} data-select-scope="notice">
          <IconWarningOutline16 />
          <span>
            {notice.text}
            {!readOnly && notice.action === 'apiKey' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettingsPage('apiKey')}
                >
                  {t('changeApiKey')}
                </button>
              </>
            ) : null}
            {!readOnly && notice.action === 'imageModels' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettingsPage('imageModels')}
                >
                  {t('imageKeyConfigure')}
                </button>
              </>
            ) : null}
            {!readOnly && notice.action === 'topUp' ? (
              <>
                {' '}
                <a
                  className={styles.noticeAction}
                  href={TOP_UP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('topUp')}
                </a>
              </>
            ) : null}
            {!readOnly && notice.action === 'switchRp' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => {
                    stopReadAloud()
                    void switchSessionMode(sessionId, 'rp').then((switched) => {
                      if (switched) {
                        regenerateReply(sessionId, message.id)
                      }
                    })
                  }}
                >
                  {t('switchToRpModeAction')}
                </button>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {!streaming && !refused && view.searchResults.length > 0 ? (
        <div
          className={clsx(styles.summary, summaryActive && styles.summaryActive)}
          onClick={() => toggleSearchPanel(summaryEntry, view.searchResults)}
        >
          <SiteThumbnails sources={view.searchResults} />
          <span>
            {t(
              view.searchResults.length === 1 ? 'messageSearchSummary' : 'messageSearchSummaries',
              { count: view.searchResults.length }
            )}
          </span>
        </div>
      ) : null}
      {streaming || readOnly ? null : (
        <AssistantMessageBottom
          sessionId={sessionId}
          message={message}
          isLast={isLast}
          copyText={copyText}
          responseText={responseText}
          editText={editText}
          refused={refused}
          versions={versions}
          onSelectVersion={onSelectVersion}
        />
      )}
    </div>
  )
})
