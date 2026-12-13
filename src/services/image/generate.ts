import { withToolBilling } from '../billing/capture.js'
import { translate, type TranslationKey } from '../../i18n/index.js'
import {
  getAbortReason,
  throwIfAborted,
  waitForAbortable,
  withAbortDeadline,
} from '../../utils/abort.js'
import { openAndroidMessagePort } from '../androidMessagePort.js'
import { ApiError } from '../api/client.js'
import {
  type ImageMime,
  type ImageModel,
  IMAGE_MIME_TYPES,
  IMAGE_PROVIDER_LABELS,
  getAgnesHost,
  imageExtension,
} from './models.js'
import type { ReportImageProgress } from './trace.js'

const ARK_URL = 'https://ark.cn-beijing.volces.com/api/v3/images/generations'
const QWEN_URL =
  'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const OPENAI_URL = 'https://api.openai.com/v1/images'

const MAX_REFERENCE_BYTES = 8 * 1024 * 1024
const MAX_RESULT_BYTES = 16 * 1024 * 1024
const MAX_RESPONSE_LENGTH = 24 * 1024 * 1024
const GENERATION_DEADLINE = 300_000

export type ImageReference = { file: Blob; name: string }
export type ImageResult = { blob: Blob; mimeType: ImageMime; width: number; height: number }

const rasterMime = (bytes: Uint8Array): ImageMime | undefined => {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte)
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) {
    return 'image/png'
  }
  if (starts(255, 216, 255)) {
    return 'image/jpeg'
  }
  if (starts(82, 73, 70, 70) && [87, 69, 66, 80].every((byte, i) => bytes[i + 8] === byte)) {
    return 'image/webp'
  }
  return undefined
}

const decode = async (blob: Blob, signal: AbortSignal) => {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await waitForAbortable(image.decode(), signal)
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

const asDataUrl = (blob: Blob, signal: AbortSignal) => {
  const reader = new FileReader()
  const result = new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.onabort = () => reject(getAbortReason(signal))
    reader.readAsDataURL(blob)
  })
  const abort = () => reader.abort()
  signal.addEventListener('abort', abort, { once: true })
  return waitForAbortable(result, signal).finally(() => signal.removeEventListener('abort', abort))
}

const prepareReference = async (
  reference: ImageReference,
  signal: AbortSignal
): Promise<ImageReference> => {
  const mime = rasterMime(new Uint8Array(await reference.file.slice(0, 12).arrayBuffer()))
  const image = await decode(reference.file, signal)
  const edge = Math.max(image.naturalWidth, image.naturalHeight)
  let blob: Blob
  if (mime && reference.file.size <= MAX_REFERENCE_BYTES && edge <= 4096) {
    blob = reference.file.slice(0, reference.file.size, mime)
  } else {
    const scale = Math.min(1, 2048 / edge)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    try {
      const context = canvas.getContext('2d')
      if (!context) {
        throw new Error('Image canvas unavailable')
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      blob = await waitForAbortable(
        new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (value) => (value ? resolve(value) : reject(new Error('Image encoding failed'))),
            'image/webp',
            0.92
          )
        }),
        signal
      )
    } finally {
      canvas.width = canvas.height = 0
    }
  }
  const outputMime = IMAGE_MIME_TYPES.find((type) => type === blob.type)
  if (!outputMime || blob.size > MAX_REFERENCE_BYTES) {
    throw new Error('Image reference exceeds the upload limit')
  }
  const name = reference.name.replace(/\.[^.]*$/, '') + '.' + imageExtension(outputMime)
  return { file: blob, name }
}

const providerError = (model: ImageModel, key: TranslationKey) =>
  new ApiError('protocol', {
    key,
    params: { provider: translate(IMAGE_PROVIDER_LABELS[model.provider]), model: model.id },
  })

const mapHttpError = (model: ImageModel, status: number, code = '') => {
  if (
    status === 401 ||
    status === 403 ||
    /invalid[_ ]?api[_ ]?key|accessdenied|permission/i.test(code)
  ) {
    return providerError(model, 'imageGenerationAuth')
  }
  if (status === 402 || status === 429 || /quota|throttl|insufficient|balance/i.test(code)) {
    return providerError(model, 'imageGenerationLimit')
  }
  if (status === 408 || status === 504) {
    return providerError(model, 'imageGenerationTimeout')
  }
  if (/sensitive|moderation|content.?filter|data.?inspection/i.test(code)) {
    return providerError(model, 'imageGenerationFiltered')
  }
  if (/modelnotfound|model_not_found|unsupportedmodel/i.test(code)) {
    return providerError(model, 'imageGenerationModelAccess')
  }
  if (status === 404) {
    return providerError(model, model.provider === 'custom'
      ? 'imageGatewayEndpointMissing'
      : 'imageGenerationModelAccess')
  }
  return providerError(model, 'imageGenerationRejected')
}

const reportResponse = (report: ReportImageProgress, status: number) =>
  report({ phase: 'receiving', ...(status >= 100 && status <= 599 && { httpStatus: status }) })

const postAgnes = async (
  body: object,
  model: ImageModel,
  signal: AbortSignal,
  report: ReportImageProgress
) => {
  const connect = getAgnesHost()
  if (!connect) {
    throw providerError(model, 'imageGenerationAndroidOnly')
  }
  const port = await openAndroidMessagePort(connect, 'chat-demo:image-generation', signal)
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const settle = (error: unknown) => {
      signal.removeEventListener('abort', abort)
      port.close()
      reject(error)
    }
    const abort = () => {
      try {
        port.postMessage('cancel')
      } finally {
        settle(getAbortReason(signal))
      }
    }
    port.onmessage = ({ data }) => {
      try {
        const result = JSON.parse(data) as {
          endpoint?: string; httpStatus?: number; status?: number; body?: string; error?: string
        }
        if (typeof result.endpoint === 'string') {
          report({ endpoint: result.endpoint })
        } else if (typeof result.httpStatus === 'number') {
          reportResponse(report, result.httpStatus)
        } else if (typeof result.status === 'number' && typeof result.body === 'string') {
          reportResponse(report, result.status)
          signal.removeEventListener('abort', abort)
          port.close()
          resolve({ status: result.status, body: result.body })
        } else if (result.error === 'timeout') {
          settle(providerError(model, 'imageGenerationTimeout'))
        } else if (result.error === 'missing_key' || result.error === 'storage') {
          settle(providerError(model, 'imageGenerationAuth'))
        } else {
          settle(providerError(model, 'imageGenerationNetwork'))
        }
      } catch (error) {
        settle(error)
      }
    }
    port.onmessageerror = () => settle(providerError(model, 'imageGenerationResponse'))
    signal.addEventListener('abort', abort, { once: true })
    try {
      throwIfAborted(signal)
      const payload = JSON.stringify(body)
      report({ phase: 'requesting' })
      port.postMessage(payload)
    } catch (error) {
      settle(error)
    }
  })
}

const postImages = async (
  model: ImageModel,
  apiKey: string | null,
  prompt: string,
  references: ImageReference[],
  signal: AbortSignal,
  report: ReportImageProgress
) => {
  const base = { model: model.id, prompt }
  const protocol = model.provider === 'custom' ? model.protocol : model.provider
  const baseUrl = model.provider === 'custom' ? model.baseUrl : undefined
  const images: string[] = []
  if (protocol !== 'openai') {
    for (const { file } of references) {
      images.push(await asDataUrl(file, signal))
    }
  }
  let endpoint: string
  let json: object
  let form: FormData | undefined
  switch (protocol) {
    case 'ark':
      endpoint = baseUrl ? `${baseUrl}/images/generations` : ARK_URL
      json = { ...base, response_format: 'b64_json', ...(images.length && { image: images }) }
      break
    case 'qwen':
      endpoint = baseUrl ? `${baseUrl}/services/aigc/multimodal-generation/generation` : QWEN_URL
      json = {
        model: model.id,
        input: {
          messages: [
            { role: 'user', content: [...images.map((image) => ({ image })), { text: prompt }] },
          ],
        },
        parameters: { response_format: 'b64_json', prompt_extend: false },
      }
      break
    case 'openai':
      endpoint = (baseUrl ? `${baseUrl}/images` : OPENAI_URL) + (references.length ? '/edits' : '/generations')
      json = { ...base, n: 1 }
      if (references.length) {
        form = new FormData()
        form.append('model', model.id)
        form.append('prompt', prompt)
        form.append('n', '1')
        for (const { file, name } of references) {
          form.append('image[]', file, name)
        }
      }
      break
    case 'agnes':
      json = {
        ...base,
        size: '1K',
        ...(images.length
          ? { extra_body: { image: images, response_format: 'b64_json' } }
          : { return_base64: true }),
      }
      if (!baseUrl) {
        return postAgnes(json, model, signal, report)
      }
      endpoint = `${baseUrl}/images/generations`
      break
  }
  const body = form ?? JSON.stringify(json)
  throwIfAborted(signal)
  report({ phase: 'requesting', endpoint })
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      ...(!form && { 'Content-Type': 'application/json' }),
    },
    credentials: 'omit',
    redirect: 'error',
    body,
    signal,
  })
  reportResponse(report, response.status)
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_LENGTH) {
    throw providerError(model, 'imageGenerationResponse')
  }
  return { status: response.status, body: await response.text() }
}

type ProviderPayload = {
  code?: string
  error?: { code?: string; type?: string }
  data?: { b64_json?: string; url?: string; error?: { code?: string } }[]
  output?: { choices?: { message?: { content?: { image?: string }[] } }[] }
}

const readResult = async (
  model: ImageModel,
  status: number,
  body: string,
  signal: AbortSignal
): Promise<ImageResult> => {
  if (body.length > MAX_RESPONSE_LENGTH) {
    throw providerError(model, 'imageGenerationResponse')
  }
  let output: ProviderPayload
  try {
    output = JSON.parse(body) as ProviderPayload
  } catch {
    if (status < 200 || status >= 300) {
      throw mapHttpError(model, status)
    }
    throw providerError(model, 'imageGenerationResponse')
  }
  const code =
    output?.error?.code ?? output?.error?.type ?? output?.code ?? output?.data?.[0]?.error?.code
  if (status < 200 || status >= 300 || output?.error || code) {
    throw mapHttpError(model, status, typeof code === 'string' ? code : '')
  }
  const qwenContent = output?.output?.choices?.[0]?.message?.content
  const qwenImage = Array.isArray(qwenContent)
    ? qwenContent.find((item) => typeof item?.image === 'string')?.image
    : undefined
  const protocol = model.provider === 'custom' ? model.protocol : model.provider
  const image =
    protocol === 'qwen' ? qwenImage : (output?.data?.[0]?.b64_json ?? output?.data?.[0]?.url)
  if (typeof image !== 'string' || !image) {
    throw providerError(model, 'imageGenerationResponse')
  }

  let raw: Blob
  try {
    if (image.startsWith('https://')) {
      const download = await fetch(image, { signal, credentials: 'omit', redirect: 'error' })
      if (!download.ok || Number(download.headers.get('content-length')) > MAX_RESULT_BYTES) {
        throw new Error('Image download failed')
      }
      raw = await download.blob()
    } else {
      const encoded = image.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '')
      if (encoded.length > Math.ceil(MAX_RESULT_BYTES / 3) * 4) {
        throw new Error('Image is too large')
      }
      const bytes = atob(encoded)
      raw = new Blob([Uint8Array.from(bytes, (char) => char.charCodeAt(0))])
    }
    const mimeType = rasterMime(new Uint8Array(await raw.slice(0, 12).arrayBuffer()))
    if (!mimeType || raw.size > MAX_RESULT_BYTES) {
      throw new Error('Invalid raster image')
    }
    const blob = raw.slice(0, raw.size, mimeType)
    const decoded = await decode(blob, signal)
    return { blob, mimeType, width: decoded.naturalWidth, height: decoded.naturalHeight }
  } catch {
    throwIfAborted(signal)
    throw providerError(model, 'imageGenerationResponse')
  }
}

export const generateImage = async (
  model: ImageModel,
  apiKey: string | null,
  prompt: string,
  references: ImageReference[],
  signal: AbortSignal,
  report: ReportImageProgress
) => {
  try {
    return await withAbortDeadline(signal, GENERATION_DEADLINE, async (deadline) => {
      const prepared: ImageReference[] = []
      try {
        for (const reference of references) {
          prepared.push(await prepareReference(reference, deadline))
        }
      } catch {
        throwIfAborted(deadline)
        throw providerError(model, 'imageGenerationReferenceInvalid')
      }
      return withToolBilling('image', signal, async (record) => {
        const { status, body } = await postImages(model, apiKey, prompt, prepared, deadline, report)
        const result = await readResult(model, status, body, deadline)
        record(undefined, 1)
        return result
      })
    })
  } catch (error) {
    throwIfAborted(signal)
    if (error instanceof ApiError) {
      throw error
    }
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw providerError(model, 'imageGenerationTimeout')
    }
    throw providerError(model, 'imageGenerationNetwork')
  }
}
