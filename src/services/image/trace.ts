import type { BuiltinImageProvider, ImageModel, ImageProvider } from './models.js'

export const IMAGE_GENERATION_PHASES = [
  'checking',
  'planning',
  'preparing',
  'requesting',
  'receiving',
] as const

export const IMAGE_MODEL_SELECTIONS = ['explicit', 'configured', 'planner', 'default'] as const
type ImageModelSelection = (typeof IMAGE_MODEL_SELECTIONS)[number]

export type ImageGenerationTrace = {
  phase: (typeof IMAGE_GENERATION_PHASES)[number]
  chatFallback?: boolean
  target?: {
    provider: ImageProvider
    model: string
    protocol: BuiltinImageProvider
    selection: ImageModelSelection
  }
  prompt?: string
  references?: { attachments: number; previous: boolean }
  endpoint?: string
  httpStatus?: number
}

export type ReportImageProgress = (update: Partial<ImageGenerationTrace>) => void

export const imageTraceTarget = (
  model: ImageModel,
  selection: ImageModelSelection
): NonNullable<ImageGenerationTrace['target']> => ({
  provider: model.provider,
  model: model.id,
  protocol: model.provider === 'custom' ? model.protocol : model.provider,
  selection,
})
