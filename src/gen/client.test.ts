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

const promptAnswer = (prompt: string, id: string): Response =>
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
                            function: {
                                name: 'set_generation_prompt',
                                arguments: JSON.stringify({prompt})
                            }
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
                fills: [{min: [4, 10, 10], max: [27, 12, 12], material: 'red'}]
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
    expect(voxelAt(candidate.volume, 11, 11, 1)).toBe(1)
    expect(bodies).toHaveLength(2)
    expect(bodies[0]?.['model']).toBe('Qwen-local')
    expect(bodies[0]?.['temperature']).toBe(0)
    expect(bodies[0]?.['reasoning_effort']).toBe('medium')
    expect(bodies[0]?.['enable_thinking']).toBe(true)
    expect(bodies[0]?.['tool_choice']).toBe('required')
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
                fills: [{min: [4, 4, 4], max: [27, 5, 5], material: 'stone'}]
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

test('image analysis sends every view once, uses guidance, and corrects a short prompt', async () => {
    const bodies: Record<string, unknown>[] = []
    const finished = Array.from({length: 90}, (_, index) => `detail${String(index + 1)}`).join(' ')
    const request: Fetcher = async (input, init) => {
        const url =
            typeof input === 'string' ? input
            : input instanceof URL ? input.href
            : input.url
        if (url.endsWith('/v1/models')) return Response.json({data: [{id: 'Qwen-vision'}]})
        if (typeof init?.body !== 'string') throw new Error('chat request has no JSON body')
        bodies.push(JSON.parse(init.body) as Record<string, unknown>)
        return bodies.length === 1 ?
                promptAnswer('far too short', 'short')
            :   promptAnswer(finished, 'good')
    }

    const result = await qwenGenerator('http://localhost:8080', request).analyze(
        {
            images: [
                {name: 'front.png', url: 'data:image/png;base64,AAAA'},
                {name: 'side.webp', url: 'data:image/webp;base64,BBBB'}
            ],
            guidance: 'The target is the smaller red race car.',
            complexity: 'complex'
        },
        new AbortController().signal
    )

    expect(result).toEqual({prompt: finished, attempts: 2})
    expect(bodies).toHaveLength(2)
    expect(bodies[0]?.['reasoning_effort']).toBe('medium')
    expect(bodies[0]?.['temperature']).toBe(0)
    expect(bodies[0]?.['tool_choice']).toBe('required')
    const firstMessages = bodies[0]?.['messages'] as readonly Record<string, unknown>[]
    const content = firstMessages[1]?.['content'] as readonly Record<string, unknown>[]
    expect(content.filter(part => part['type'] === 'image_url')).toHaveLength(2)
    expect(String(content[0]?.['text'])).toContain('smaller red race car')
    expect(String(content[0]?.['text'])).toContain('complex')
    const retryMessages = bodies[1]?.['messages'] as readonly Record<string, unknown>[]
    expect(
        retryMessages.some(message => String(message['content']).includes('expected 80-180'))
    ).toBe(true)
})

test('voxel generation remains text-only after image analysis', async () => {
    const bodies: Record<string, unknown>[] = []
    const prompt = Array.from({length: 80}, () => 'shape').join(' ')
    const request: Fetcher = async (input, init) => {
        const url =
            typeof input === 'string' ? input
            : input instanceof URL ? input.href
            : input.url
        if (url.endsWith('/v1/models')) return Response.json({data: [{id: 'Qwen-vision'}]})
        if (typeof init?.body !== 'string') throw new Error('chat request has no JSON body')
        const body = JSON.parse(init.body) as Record<string, unknown>
        bodies.push(body)
        const tools = body['tools'] as readonly {function?: {name?: string}}[]
        return tools[0]?.function?.name === 'set_generation_prompt' ?
                promptAnswer(prompt, 'prompt')
            :   answer(
                    {
                        materials: [{name: 'red', color: '#ff0000'}],
                        fills: [{min: [4, 4, 4], max: [27, 5, 5], material: 'red'}]
                    },
                    'voxels'
                )
    }
    const generator = qwenGenerator('http://localhost:8080', request)
    await generator.analyze(
        {
            images: [{name: 'front.png', url: 'data:image/png;base64,AAAA'}],
            guidance: '',
            complexity: 'medium'
        },
        new AbortController().signal
    )
    await generator.generate(
        {prompt, complexity: 'medium', seed: 1001},
        new AbortController().signal
    )

    const generationMessages = bodies[1]?.['messages'] as readonly {content?: unknown}[]
    expect(generationMessages.every(message => typeof message.content === 'string')).toBe(true)
    expect(JSON.stringify(bodies[1])).not.toContain('data:image')
})

test('image analysis refuses more than eight views before contacting Qwen', async () => {
    let contacted = false
    const generator = qwenGenerator('http://localhost:8080', async () => {
        contacted = true
        throw new Error('must not be called')
    })
    let error: unknown
    try {
        await generator.analyze(
            {
                images: Array.from({length: 9}, (_, index) => ({
                    name: `${String(index)}.png`,
                    url: 'data:image/png;base64,AAAA'
                })),
                guidance: '',
                complexity: 'medium'
            },
            new AbortController().signal
        )
    } catch (caught) {
        error = caught
    }
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('maximum of 8')
    expect(contacted).toBe(false)
})
