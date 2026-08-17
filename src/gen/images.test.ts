import {expect, test} from 'bun:test'
import {MAX_PROMPT_IMAGE_BYTES, preparePromptImage, promptImageError} from './images'

test('prompt images accept only the three declared formats under 10 MB', () => {
    expect(promptImageError(new File(['x'], 'view.png', {type: 'image/png'}))).toBeUndefined()
    expect(promptImageError(new File(['x'], 'view.jpg', {type: 'image/jpeg'}))).toBeUndefined()
    expect(promptImageError(new File(['x'], 'view.webp', {type: 'image/webp'}))).toBeUndefined()
    expect(promptImageError(new File(['x'], 'view.gif', {type: 'image/gif'}))).toContain(
        'PNG, JPEG, or WebP'
    )
    const tooLarge = {
        name: 'huge.png',
        type: 'image/png',
        size: MAX_PROMPT_IMAGE_BYTES + 1
    } as File
    expect(promptImageError(tooLarge)).toContain('larger than 10 MB')
})

test('a decoded image below 1536 pixels is kept byte-for-byte as a data URL', async () => {
    const realBitmap = globalThis.createImageBitmap
    let closed = false
    globalThis.createImageBitmap = async () =>
        Promise.resolve({
            width: 640,
            height: 480,
            close: () => {
                closed = true
            }
        })
    try {
        const image = await preparePromptImage(
            new File(['original'], 'front.png', {type: 'image/png'})
        )
        expect(image.name).toBe('front.png')
        expect([image.width, image.height]).toEqual([640, 480])
        expect(image.url).toStartWith('data:image/png;base64,')
        expect(closed).toBe(true)
    } finally {
        globalThis.createImageBitmap = realBitmap
    }
})

test('a large image is proportionally resized to a 1536-pixel long edge', async () => {
    const realBitmap = globalThis.createImageBitmap
    const realContext = HTMLCanvasElement.prototype.getContext
    const realToBlob = HTMLCanvasElement.prototype.toBlob
    let drawn: readonly number[] = []
    globalThis.createImageBitmap = async () =>
        Promise.resolve({width: 3000, height: 2000, close: () => undefined})
    HTMLCanvasElement.prototype.getContext = (() => ({
        drawImage: (_image: unknown, x: number, y: number, width: number, height: number) => {
            drawn = [x, y, width, height]
        }
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.toBlob = callback => {
        callback(new Blob(['resized'], {type: 'image/webp'}))
    }
    try {
        const image = await preparePromptImage(
            new File(['original'], 'angle.webp', {type: 'image/webp'})
        )
        expect([image.width, image.height]).toEqual([1536, 1024])
        expect(drawn).toEqual([0, 0, 1536, 1024])
        expect(image.url).toStartWith('data:image/webp;base64,')
    } finally {
        globalThis.createImageBitmap = realBitmap
        HTMLCanvasElement.prototype.getContext = realContext
        HTMLCanvasElement.prototype.toBlob = realToBlob
    }
})
