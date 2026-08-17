import {expect, test} from 'bun:test'
import {voxelAt} from '../render/volume'
import {qwenGenerator, type Fetcher} from './client'

const answer = (args: object, id: string): Response =>
    Response.json({
        choices: [
            {
                message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                        {
                            id,
                            type: 'function',
                            function: {name: 'apply_voxel_edits', arguments: JSON.stringify(args)}
                        }
                    ]
                }
            }
        ]
    })

test('the local client discovers the model, forces the safe tool, and retries exact rejection feedback', async () => {
    const bodies: Record<string, unknown>[] = []
    let chats = 0
    const request: Fetcher = async (input, init) => {
        const url =
            typeof input === 'string' ? input
            : input instanceof URL ? input.href
            : input.url
        if (url.endsWith('/v1/models')) return Response.json({data: [{id: 'Qwen-local'}]})
        if (typeof init?.body !== 'string') throw new Error('chat request has no JSON body')
        bodies.push(JSON.parse(init.body) as Record<string, unknown>)
        chats += 1
        if (chats === 1) {
            return answer(
                {
                    materials: [{name: 'red', color: '#ff0000'}],
                    fills: [
                        {min: [1, 1, 1], max: [1, 1, 1], material: 'red'},
                        {min: [8, 8, 8], max: [8, 8, 8], material: 'red'}
                    ]
                },
                'bad'
            )
        }
        return answer(
            {
                materials: [{name: 'red', color: '#ff0000'}],
                fills: [{min: [10, 10, 10], max: [12, 12, 12], material: 'red'}]
            },
            'good'
        )
    }
    const generator = qwenGenerator('http://localhost:8080', request)
    const candidate = await generator.generate(
        {prompt: 'A red cube', complexity: 'medium', seed: 1001},
        new AbortController().signal
    )

    expect(candidate.attempts).toBe(2)
    expect(voxelAt(candidate.volume, 11, 11, 11)).toBe(1)
    expect(bodies).toHaveLength(2)
    expect(bodies[0]?.['model']).toBe('Qwen-local')
    expect(bodies[0]?.['temperature']).toBe(0)
    expect(bodies[0]?.['reasoning_effort']).toBe('medium')
    expect(bodies[0]?.['enable_thinking']).toBe(true)
    expect(bodies[0]?.['tool_choice']).toEqual({
        type: 'function',
        function: {name: 'apply_voxel_edits'}
    })
    const messages = bodies[1]?.['messages'] as readonly Record<string, unknown>[]
    expect(messages.some(message => String(message['content']).includes('2 disconnected'))).toBe(
        true
    )
})

test('a transient server failure consumes one attempt rather than failing the candidate', async () => {
    let chats = 0
    const request: Fetcher = async input => {
        const url =
            typeof input === 'string' ? input
            : input instanceof URL ? input.href
            : input.url
        if (url.endsWith('/v1/models')) return Response.json({data: [{id: 'Qwen-local'}]})
        chats += 1
        if (chats === 1) return new Response('busy', {status: 503})
        return answer(
            {
                materials: [{name: 'stone', color: '#777777'}],
                fills: [{min: [4, 4, 4], max: [5, 5, 5], material: 'stone'}]
            },
            'retry'
        )
    }
    const candidate = await qwenGenerator('http://localhost:8080', request).generate(
        {prompt: 'A stone cube', complexity: 'simple', seed: 7},
        new AbortController().signal
    )

    expect(candidate.attempts).toBe(2)
    expect(chats).toBe(2)
})
