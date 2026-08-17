import type {PromptImage} from './types'

export const MAX_PROMPT_IMAGES = 8
export const MAX_PROMPT_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_PROMPT_IMAGE_EDGE = 1536
export const PROMPT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp'

const ALLOWED_TYPES = new Set(PROMPT_IMAGE_ACCEPT.split(','))

export interface PreparedPromptImage extends PromptImage {
    readonly width: number
    readonly height: number
}

export const promptImageError = (file: File): string | undefined => {
    if (!ALLOWED_TYPES.has(file.type)) {
        return `${file.name}: use a PNG, JPEG, or WebP image.`
    }
    if (file.size > MAX_PROMPT_IMAGE_BYTES) {
        return `${file.name}: image is larger than 10 MB.`
    }
    return undefined
}

const dataUrl = async (blob: Blob): Promise<string> =>
    new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.addEventListener('load', () => {
            if (typeof reader.result === 'string') resolve(reader.result)
            else reject(new Error('The browser could not read the image.'))
        })
        reader.addEventListener('error', () => {
            reject(new Error('The browser could not read the image.'))
        })
        reader.readAsDataURL(blob)
    })

const canvasBlob = async (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
    new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob) resolve(blob)
            else reject(new Error('The browser could not resize the image.'))
        }, type)
    })

/** Decode once to reject corrupt files, and shrink only the images that exceed Qwen's input budget. */
export const preparePromptImage = async (file: File): Promise<PreparedPromptImage> => {
    const invalid = promptImageError(file)
    if (invalid) throw new Error(invalid)

    let bitmap: ImageBitmap
    try {
        bitmap = await createImageBitmap(file)
    } catch {
        throw new Error(`${file.name}: the browser could not decode this image.`)
    }

    try {
        const longEdge = Math.max(bitmap.width, bitmap.height)
        if (longEdge <= MAX_PROMPT_IMAGE_EDGE) {
            return {
                name: file.name,
                url: await dataUrl(file),
                width: bitmap.width,
                height: bitmap.height
            }
        }

        const scale = MAX_PROMPT_IMAGE_EDGE / longEdge
        const width = Math.max(1, Math.round(bitmap.width * scale))
        const height = Math.max(1, Math.round(bitmap.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error(`${file.name}: image resizing is unavailable.`)
        context.drawImage(bitmap, 0, 0, width, height)
        const resized = await canvasBlob(canvas, file.type)
        return {name: file.name, url: await dataUrl(resized), width, height}
    } finally {
        bitmap.close()
    }
}
