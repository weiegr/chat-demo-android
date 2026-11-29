import clsx from 'clsx'
import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { saveDownloadBlob } from '../../services/chat/backup.js'
import { loadSessionAttachment } from '../../services/chat/store.js'
import type { CloudGeneratedImage } from '../../services/chat/types.js'
import { imageExtension } from '../../services/image/models.js'
import { savePixelImage } from '../../services/image/saveImage.js'
import { showToast } from '../base/toastState.js'
import { useFileUrl } from '../files/useFileUrl.js'
import { openImagePreview } from './imagePreviewState.js'
import styles from './ReplyArea.module.css'

const ImageCard = ({
  src,
  alt,
  label,
  large,
  pixelated,
  save,
}: {
  src: string
  alt: string
  label: string
  large: boolean
  pixelated: boolean
  save: () => Promise<unknown>
}) => {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)

  const saveImage = async () => {
    if (saving) {
      return
    }
    setSaving(true)
    try {
      await save()
      showToast({ key: 'toolImageSaved' })
    } catch {
      showToast({ key: 'toolImageSaveFail' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <figure
      className={clsx(
        styles.imageCard,
        large && styles.imageCardLarge,
        !pixelated && styles.cloudImageCard
      )}
    >
      <button
        type="button"
        className={clsx(
          styles.imageThumb,
          large && styles.imageThumbLarge,
          !pixelated && styles.cloudImageThumb
        )}
        onClick={() => openImagePreview(src, alt, pixelated)}
        aria-label={t('toolImageZoom')}
        title={t('toolImageZoom')}
      >
        <img
          className={pixelated ? styles.pixelImage : styles.cloudImage}
          src={src}
          alt={alt}
          draggable={false}
        />
      </button>
      <figcaption className={styles.imageMeta}>
        <span className={styles.imageTitle} title={label}>
          {label}
        </span>
        <button type="button" className={styles.imageSave} onClick={saveImage} disabled={saving}>
          {t(saving ? 'toolImageSaving' : 'toolImageSave')}
        </button>
      </figcaption>
    </figure>
  )
}

export const GeneratedImageCard = ({
  dataUrl,
  title,
  large = false,
}: {
  dataUrl: string
  title?: string
  large?: boolean
}) => {
  const t = useTranslate()
  const alt = title?.trim() || t('toolImageAlt')
  return (
    <ImageCard
      src={dataUrl}
      alt={alt}
      label={alt}
      large={large}
      pixelated
      save={() => savePixelImage(dataUrl)}
    />
  )
}

export const CloudImageCard = ({
  image,
  sessionId,
}: {
  image: CloudGeneratedImage
  sessionId: string
}) => {
  const t = useTranslate()
  const src = useFileUrl(image.fileId, sessionId)
  if (!src) {
    return src === null ? <span role="status">{t('imageGenerationFileMissing')}</span> : null
  }
  const save = async () => {
    const blob = await loadSessionAttachment(sessionId, image.fileId)
    if (!blob) {
      throw new Error('Image file unavailable')
    }
    const name = `abyss-image-${image.fileId.slice(0, 12)}.${imageExtension(image.mimeType)}`
    await saveDownloadBlob(name, blob)
  }
  return (
    <ImageCard
      src={src}
      alt={t('imageGenerationAlt')}
      label={image.model}
      large
      pixelated={false}
      save={save}
    />
  )
}
