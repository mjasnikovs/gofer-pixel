import {expect, test} from 'bun:test'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {createVolume} from '../render/volume'
import type {GeneratedCandidate, Generator} from '../gen/types'
import {GenerateDialog} from './GenerateDialog'

const typePrompt = (field: HTMLTextAreaElement, text: string): void => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(field, text)
    field.dispatchEvent(new Event('input', {bubbles: true}))
}

const button = (label: string): HTMLButtonElement => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        control =>
            control.getAttribute('aria-label') === label || control.textContent.trim() === label
    )
    if (!found) throw new Error(`no button labelled ${label}`)
    return found
}

const withImageDecoder = async (run: () => Promise<void>): Promise<void> => {
    const realBitmap = globalThis.createImageBitmap
    globalThis.createImageBitmap = async () =>
        Promise.resolve({width: 64, height: 48, close: () => undefined})
    try {
        await run()
    } finally {
        globalThis.createImageBitmap = realBitmap
    }
}

const chooseImages = async (files: readonly File[]): Promise<void> => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error('no reference image input')
    Object.defineProperty(input, 'files', {value: files, configurable: true})
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}))
        for (let flush = 0; flush < 8; flush += 1) await Promise.resolve()
    })
    for (const _file of files) {
        await act(async () => {
            await new Promise<void>(resolve => {
                const reader = new FileReader()
                reader.addEventListener('load', () => {
                    resolve()
                })
                reader.readAsText(new Blob(['']))
            })
            for (let flush = 0; flush < 8; flush += 1) await Promise.resolve()
        })
    }
}

test('completed candidates appear independently and selecting one aborts the remaining queue', async () => {
    const volume = createVolume(32, 32, 32)
    volume.data[0] = 1
    volume.palette.set([200, 40, 30, 255], 4)
    let secondAborted = false
    let calls = 0
    const generator: Generator = {
        model: async () => 'Qwen-test',
        analyze: async request => ({prompt: request.guidance, attempts: 1}),
        generate: async (request, signal) => {
            calls += 1
            if (calls === 1) return {volume, prompt: request.prompt, attempts: 1}
            return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    secondAborted = true
                    reject(new DOMException('cancelled', 'AbortError'))
                })
            })
        }
    }
    let accepted: GeneratedCandidate | undefined
    let closed = false
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
        root.render(
            <GenerateDialog
                generator={generator}
                onClose={() => {
                    closed = true
                }}
                onAccept={candidate => {
                    accepted = candidate
                }}
            />
        )
    })

    const area = document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')
    if (!area) throw new Error('no prompt field')
    await act(async () => {
        typePrompt(area, 'A red apple with a green leaf')
    })
    const count = [...document.querySelectorAll<HTMLElement>('[role="slider"]')].find(
        slider => slider.getAttribute('aria-valuenow') === '1'
    )
    if (!count) throw new Error('no candidate slider')
    await act(async () => {
        count.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}))
    })
    expect(count.getAttribute('aria-valuenow')).toBe('2')

    await act(async () => {
        button('Generate').click()
        await Promise.resolve()
        await Promise.resolve()
    })
    expect(document.querySelectorAll('[data-status="completed"]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-status="running"]')).toHaveLength(1)

    await act(async () => {
        button('Use candidate 1').click()
    })
    expect(accepted?.prompt).toBe('A red apple with a green leaf')
    expect(secondAborted).toBe(true)
    expect(closed).toBe(false)

    await act(async () => {
        root.unmount()
    })
    host.remove()
})

test('Cancel aborts an active request and discards the dialog', async () => {
    let aborted = false
    const generator: Generator = {
        model: async () => 'Qwen-test',
        analyze: async request => ({prompt: request.guidance, attempts: 1}),
        generate: async (_request, signal) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    aborted = true
                    reject(new DOMException('cancelled', 'AbortError'))
                })
            })
    }
    let closed = false
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
        root.render(
            <GenerateDialog
                generator={generator}
                onClose={() => {
                    closed = true
                }}
                onAccept={() => undefined}
            />
        )
    })
    const area = document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')
    if (!area) throw new Error('no prompt field')
    await act(async () => {
        typePrompt(area, 'A stone gatehouse')
        button('Generate').click()
        await Promise.resolve()
    })
    await act(async () => {
        button('Cancel').click()
    })
    expect(aborted).toBe(true)
    expect(closed).toBe(true)

    await act(async () => {
        root.unmount()
    })
    host.remove()
})

test('multiple images replace the guided prompt once and can restore the previous text', async () => {
    const analyzed = Array.from({length: 90}, (_, index) => `feature${String(index + 1)}`).join(' ')
    let received:
        | {readonly imageCount: number; readonly guidance: string; readonly complexity: string}
        | undefined
    const generator: Generator = {
        model: async () => 'Qwen-vision-test',
        analyze: async request => {
            received = {
                imageCount: request.images.length,
                guidance: request.guidance,
                complexity: request.complexity
            }
            return {prompt: analyzed, attempts: 1}
        },
        generate: async request => ({
            volume: createVolume(32, 32, 32),
            prompt: request.prompt,
            attempts: 1
        })
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await withImageDecoder(async () => {
        await act(async () => {
            root.render(
                <GenerateDialog
                    generator={generator}
                    onClose={() => undefined}
                    onAccept={() => undefined}
                />
            )
        })
        const area = document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')
        if (!area) throw new Error('no prompt field')
        await act(async () => {
            typePrompt(area, 'Use the red car, not the blue truck.')
        })
        await chooseImages([
            new File(['front'], 'front.png', {type: 'image/png'}),
            new File(['side'], 'side.webp', {type: 'image/webp'})
        ])
        expect(document.querySelectorAll('.generate-image')).toHaveLength(2)

        await act(async () => {
            button('Analyze images').click()
            await Promise.resolve()
            await Promise.resolve()
        })
        expect(received).toEqual({
            imageCount: 2,
            guidance: 'Use the red car, not the blue truck.',
            complexity: 'medium'
        })
        expect(area.value).toBe(analyzed)
        expect(document.querySelectorAll('.generate-image')).toHaveLength(2)

        await act(async () => {
            button('Restore previous prompt').click()
        })
        expect(area.value).toBe('Use the red car, not the blue truck.')
    })

    await act(async () => {
        root.unmount()
    })
    host.remove()
})

test('Stop analysis aborts only the analysis and keeps the dialog, images, and prompt', async () => {
    let analysisAborted = false
    const generator: Generator = {
        model: async () => 'Qwen-vision-test',
        analyze: async (_request, signal) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    analysisAborted = true
                    reject(new DOMException('cancelled', 'AbortError'))
                })
            }),
        generate: async request => ({
            volume: createVolume(32, 32, 32),
            prompt: request.prompt,
            attempts: 1
        })
    }
    let closed = false
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await withImageDecoder(async () => {
        await act(async () => {
            root.render(
                <GenerateDialog
                    generator={generator}
                    onClose={() => {
                        closed = true
                    }}
                    onAccept={() => undefined}
                />
            )
        })
        const area = document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')
        if (!area) throw new Error('no prompt field')
        await act(async () => {
            typePrompt(area, 'Keep this guidance')
        })
        await chooseImages([new File(['front'], 'front.png', {type: 'image/png'})])
        await act(async () => {
            button('Analyze images').click()
            await Promise.resolve()
        })
        await act(async () => {
            button('Stop analysis').click()
            await Promise.resolve()
        })

        expect(analysisAborted).toBe(true)
        expect(closed).toBe(false)
        expect(area.value).toBe('Keep this guidance')
        expect(document.querySelectorAll('.generate-image')).toHaveLength(1)
        expect(button('Analyze images').disabled).toBe(false)
    })

    await act(async () => {
        root.unmount()
    })
    host.remove()
})
