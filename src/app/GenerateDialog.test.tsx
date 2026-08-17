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

test('completed candidates appear independently and selecting one aborts the remaining queue', async () => {
    const volume = createVolume(32, 32, 32)
    volume.data[0] = 1
    volume.palette.set([200, 40, 30, 255], 4)
    let secondAborted = false
    let calls = 0
    const generator: Generator = {
        model: async () => 'Qwen-test',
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
