import { useTranslate } from '../../i18n/index.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { IconEditOutline16 } from '../base/icons.js'
import { startReplyEdit, useUserEdit } from './userEditState.js'

export const EditReplyButton = ({
  sessionId,
  replyId,
  text,
  disabled,
}: {
  sessionId: string
  replyId: string
  text: string
  disabled: boolean
}) => {
  const t = useTranslate()
  const editing = useUserEdit((state) => state.active?.sessionId === sessionId)
  return (
    <IconButton
      icon={<IconEditOutline16 />}
      tooltip={t('editReply')}
      tooltipPlacement="bottom"
      disabled={disabled || editing}
      onClick={() => {
        stopReadAloud()
        startReplyEdit(sessionId, replyId, text)
      }}
    />
  )
}
