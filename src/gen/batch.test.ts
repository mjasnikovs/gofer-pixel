import {expect, test} from 'bun:test'
import {createVolume} from '../render/volume'
import {generateBatch} from './batch'
import type {CandidateResult, Generator} from './types'

test('a batch is sequential and reports every independent candidate', async () => {
    let active = 0
    let maximum = 0
    const seeds: number[] = []
    const generator: Generator = {
        model: async () => 'qwen',
        analyze: async request => ({prompt: request.guidance, attempts: 1}),
        generate: async request => {
            active += 1
            maximum = Math.max(maximum, active)
            seeds.push(request.seed)
            await Promise.resolve()
            active -= 1
            return {volume: createVolume(32, 32, 32), prompt: request.prompt, attempts: 1}
        }
    }
    const results: CandidateResult[] = []
    await generateBatch(generator, {
        prompt: 'duck',
        complexity: 'medium',
        count: 3,
        signal: new AbortController().signal,
        onResult: (_index, result) => results.push(result)
    })

    expect(maximum).toBe(1)
    expect(seeds).toEqual([1001, 1002, 1003])
    expect(results.map(result => result.status)).toEqual(['completed', 'completed', 'completed'])
})

test('one failed candidate does not stop the remaining queue', async () => {
    let calls = 0
    const generator: Generator = {
        model: async () => 'qwen',
        analyze: async request => ({prompt: request.guidance, attempts: 1}),
        generate: async request => {
            calls += 1
            if (calls === 1) throw new Error('three rejected attempts')
            return {volume: createVolume(32, 32, 32), prompt: request.prompt, attempts: 1}
        }
    }
    const statuses: string[] = []
    await generateBatch(generator, {
        prompt: 'castle',
        complexity: 'complex',
        count: 2,
        signal: new AbortController().signal,
        onResult: (_index, result) => statuses.push(result.status)
    })

    expect(statuses).toEqual(['failed', 'completed'])
})

test('an aborted queue starts no next candidate', async () => {
    const controller = new AbortController()
    let calls = 0
    const generator: Generator = {
        model: async () => 'qwen',
        analyze: async request => ({prompt: request.guidance, attempts: 1}),
        generate: async request => {
            calls += 1
            controller.abort()
            return {volume: createVolume(32, 32, 32), prompt: request.prompt, attempts: 1}
        }
    }
    let error: unknown
    try {
        await generateBatch(generator, {
            prompt: 'apple',
            complexity: 'simple',
            count: 4,
            signal: controller.signal,
            onResult: () => undefined
        })
    } catch (caught) {
        error = caught
    }
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).message).toBe('Generation cancelled')
    expect(calls).toBe(1)
})
