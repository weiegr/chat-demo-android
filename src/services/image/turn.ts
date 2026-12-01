import { translate } from '../../i18n/index.js'
import { throwIfAborted, waitForAbortable } from '../../utils/abort.js'
import { ApiError } from '../api/client.js'
import { getAudioSpectrogramIds } from '../audio/metadata.js'
import type { CloudGeneratedImage, Message, UserMessage } from '../chat/types.js'
import { imageGatewayMode, initializeImageGateway, useImageGateway } from './gateway.js'
import { generateImage, type ImageReference } from './generate.js'
import { configuredImageKeys, initializeImageKeys } from './keys.js'
import {
  availableImageProviders,
  BUILTIN_IMAGE_PROVIDERS,
  IMAGE_MODELS,
  IMAGE_PROVIDER_LABELS,
  imageExtension,
  MAX_IMAGE_REFERENCES,
  type BuiltinImageProvider,
  type CustomImageModel,
  type ImageModel,
} from './models.js'
import { planImageGeneration, type ImageCommand } from './planGeneration.js'
import { imageTraceTarget, type ReportImageProgress } from './trace.js'

export const imageTurnAttachments = (question: UserMessage) => {
  const audioImages = getAudioSpectrogramIds(question.files)
  return question.files.filter(
    (file) =>
      file.isImage && !audioImages.has(file.id) && !question.video?.frameIds.includes(file.id)
  )
}

const latestImage = (history: Message[]): CloudGeneratedImage | undefined => {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (
      message.role === 'assistant' &&
      message.status === 'done' &&
      message.stopReason !== 'refusal'
    ) {
      const block = message.blocks.findLast(
        (item) =>
          item.type === 'client_tool_result' &&
          item.status === 'done' &&
          !item.is_error &&
          item.cloudImage
      )
      if (block?.type === 'client_tool_result') {
        return block.cloudImage
      }
    }
  }
  return undefined
}

const chooseGateway = (
  candidates: BuiltinImageProvider[],
  defaultProvider: BuiltinImageProvider | null
) => {
  if (candidates.length < 2) {
    return candidates[0]
  }
  if (defaultProvider && candidates.includes(defaultProvider)) {
    return defaultProvider
  }
  throw new ApiError('protocol', { key: 'imageGatewayAmbiguous' })
}

const resolveActiveGateways = (settings: ReturnType<typeof useImageGateway.getState>) => {
  const providers = BUILTIN_IMAGE_PROVIDERS.filter(
    (provider) => settings.gateways[provider] && imageGatewayMode(provider, settings) === 'gateway'
  )
  const { defaultProvider } = settings
  // 唯一启用的网关可直接使用，多个网关才需要指定默认值。
  const preferred =
    defaultProvider && providers.includes(defaultProvider)
      ? defaultProvider
      : providers.length === 1
        ? providers[0]
        : null
  return { providers, preferred }
}

export const runImageTurn = async ({
  question,
  history,
  command,
  textKey,
  loadFile,
  report,
  signal,
}: {
  question: UserMessage
  history: Message[]
  command?: ImageCommand
  textKey: string | null
  loadFile: (id: string) => Promise<Blob | undefined>
  report: ReportImageProgress
  signal: AbortSignal
}) => {
  if (command?.gateway === null) {
    throw new ApiError('protocol', { key: 'imageGatewayInvalidRequest' })
  }
  if (command && !command.prompt) {
    throw new ApiError('protocol', { key: 'imageGenerationPromptMissing' })
  }
  if (command?.model && !availableImageProviders().includes(command.model.provider)) {
    throw new ApiError('protocol', { key: 'imageGenerationAndroidOnly' })
  }
  await waitForAbortable(Promise.all([initializeImageKeys(), initializeImageGateway()]), signal)
  const keys = configuredImageKeys()
  const chosen = command?.model
  const settings = useImageGateway.getState()
  const { gateways } = settings
  const { providers: activeGateways, preferred: activeDefault } = resolveActiveGateways(settings)
  const target = command?.gateway
  const commandModelId =
    !chosen && !target && command?.explicit ? /^\S+/.exec(command.prompt)?.[0] : undefined
  const matches = activeGateways.filter((provider) => {
    const gateway = gateways[provider]
    return (
      gateway &&
      (target
        ? gateway.baseUrl === target.baseUrl
        : !!commandModelId && gateway.modelIds.includes(commandModelId))
    )
  })
  const matchingModel = target
    ? matches.filter((provider) => gateways[provider]?.modelIds.includes(target.id))
    : []
  const specifiedProvider = chooseGateway(
    matchingModel.length ? matchingModel : matches,
    activeDefault
  )
  const specifiedId = target?.id ?? (specifiedProvider ? commandModelId : undefined)
  if (command?.unknownModel && !specifiedId) {
    throw new ApiError('protocol', {
      key: 'imageGenerationUnknownModel',
      params: { model: command.unknownModel },
    })
  }
  const imageCommand =
    !target && command && commandModelId && specifiedId
      ? { ...command, prompt: command.prompt.slice(commandModelId.length).trim() }
      : command
  if (imageCommand && !imageCommand.prompt) {
    throw new ApiError('protocol', { key: 'imageGenerationPromptMissing' })
  }
  const protocol = specifiedProvider ?? (!target && !chosen ? activeDefault : null)
  const savedGateway = protocol ? gateways[protocol] : undefined
  const baseUrl = target?.baseUrl ?? savedGateway?.baseUrl
  const gatewayModels = specifiedId ? [specifiedId] : savedGateway?.modelIds
  const customModel: CustomImageModel | undefined =
    baseUrl && gatewayModels
      ? {
          provider: 'custom',
          baseUrl,
          id: gatewayModels[0],
          protocol: protocol ?? 'openai',
        }
      : undefined
  if (chosen && !keys.some(({ provider }) => provider === chosen.provider)) {
    throw new ApiError('protocol', {
      key: 'imageGenerationKeyMissing',
      params: { provider: translate(IMAGE_PROVIDER_LABELS[chosen.provider]) },
    })
  }
  if (!keys.length && !customModel && activeGateways.length > 1) {
    throw new ApiError('protocol', { key: 'imageGatewayAmbiguous' })
  }
  if (!keys.length && !customModel) {
    if (command?.explicit) {
      throw new ApiError('protocol', { key: 'imageGenerationNoKey' })
    }
    return null
  }
  if (!textKey) {
    throw new ApiError('http', { key: 'replyInvalidApiKey' }, 401)
  }

  const current = imageTurnAttachments(question)
  const previous = latestImage(history)
  const fixedModel = customModel ?? chosen
  const fixedSelection = specifiedId || chosen ? 'explicit' : 'configured'
  report({
    phase: 'planning',
    ...(fixedModel &&
      (!gatewayModels || gatewayModels.length === 1) && {
        target: imageTraceTarget(fixedModel, fixedSelection),
      }),
  })
  const plan = await planImageGeneration(
    textKey,
    {
      text: question.content,
      command: imageCommand,
      gatewayModels,
      providers: keys.map(({ provider }) => provider),
      currentImages: current.length,
      previousModel: previous?.model,
      hasPreviousImage: !!previous,
    },
    signal
  )
  if (plan.action === 'chat') {
    return null
  }

  const currentReferences =
    plan.reference === 'current' ||
    plan.reference === 'both' ||
    (plan.reference === 'none' && plan.action === 'edit' && current.length > 0)
  const previousReference = plan.reference === 'previous' || plan.reference === 'both'
  const plannedModel = keys.length > 1 ? plan.model : undefined
  const model: ImageModel =
    customModel && plan.gatewayModel
      ? { ...customModel, id: plan.gatewayModel }
      : (fixedModel ??
        plannedModel ?? {
          provider: keys[0].provider,
          id: IMAGE_MODELS[keys[0].provider][0],
        })
  report({
    phase: 'preparing',
    target: imageTraceTarget(
      model,
      plan.gatewayModel
        ? 'planner'
        : fixedModel
          ? fixedSelection
          : plannedModel
            ? 'planner'
            : 'default'
    ),
    prompt: plan.prompt,
    references: {
      attachments: currentReferences ? current.length : 0,
      previous: previousReference,
    },
  })
  const missing = () => new ApiError('protocol', { key: 'imageGenerationReferenceMissing' })
  if ((previousReference && !previous) || (currentReferences && current.length === 0)) {
    throw missing()
  }
  const files = currentReferences ? current : []
  const sources = files.map(({ id, name }) => ({ id, name }))
  if (previousReference && previous) {
    sources.push({ id: previous.fileId, name: `generated.${imageExtension(previous.mimeType)}` })
  }
  if (!sources.length && plan.action === 'edit') {
    throw missing()
  }
  if (sources.length > MAX_IMAGE_REFERENCES) {
    throw new ApiError('protocol', {
      key: 'imageGenerationReferenceLimit',
      params: { count: MAX_IMAGE_REFERENCES },
    })
  }
  const references: ImageReference[] = []
  for (const { id, name } of sources) {
    const file = await waitForAbortable(loadFile(id), signal)
    if (!file?.size) {
      throw missing()
    }
    references.push({ file, name })
  }
  if (model.provider === 'custom') {
    const settings = useImageGateway.getState()
    const { providers, preferred } = resolveActiveGateways(settings)
    const currentGateway = settings.gateways[model.protocol]
    const sameUrl = currentGateway?.baseUrl === model.baseUrl
    if (
      !target &&
      (!sameUrl ||
        !currentGateway.modelIds.includes(model.id) ||
        !providers.includes(model.protocol) ||
        (!specifiedId && preferred !== model.protocol))
    ) {
      throw new ApiError('protocol', { key: 'imageGatewayChanged' })
    }
    const apiKey = sameUrl ? currentGateway.apiKey : null
    const result = await generateImage(model, apiKey, plan.prompt, references, signal, report)
    return { ...result, model }
  }
  // A key can be replaced or cleared while DeepSeek is preparing the prompt.
  throwIfAborted(signal)
  const key = configuredImageKeys().find(({ provider }) => provider === model.provider)
  if (!key) {
    throw new ApiError('protocol', {
      key: 'imageGenerationKeyMissing',
      params: { provider: translate(IMAGE_PROVIDER_LABELS[model.provider]) },
    })
  }
  const result = await generateImage(model, key.apiKey, plan.prompt, references, signal, report)
  return { ...result, model }
}
