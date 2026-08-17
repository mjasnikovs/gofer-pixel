import {applyVoxelEdits} from './scene'
import {correctionPrompt, SYSTEM_PROMPT, userPrompt} from './prompt'
import {EDIT_TOOL, FORCED_EDIT} from './tools'
import type {GeneratedCandidate, GenerationRequest, Generator} from './types'

const BASE_URL = 'http://localhost:8080'

export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

interface ChatMessage {
    readonly role: 'system' | 'user' | 'assistant' | 'tool'
    readonly content?: string | null
    readonly tool_calls?: readonly ToolCall[]
    readonly tool_call_id?: string
    readonly name?: string
}

interface ToolCall {
    readonly id?: string
    readonly function?: {readonly name?: string; readonly arguments?: string}
}

const responseJson = async (response: Response): Promise<unknown> => {
    if (!response.ok) {
        const detail = await response.text()
        throw new Error(
            `Qwen server returned ${String(response.status)}${detail ? `: ${detail}` : ''}`
        )
    }
    return response.json()
}

const modelFrom = (value: unknown): string => {
    if (typeof value !== 'object' || value === null)
        throw new Error('Qwen returned an invalid model list')
    const data = (value as Record<string, unknown>)['data']
    const first: unknown = Array.isArray(data) ? data[0] : undefined
    if (typeof first !== 'object' || first === null) {
        throw new Error('No model is loaded at localhost:8080')
    }
    const id = (first as Record<string, unknown>)['id']
    if (typeof id !== 'string') throw new Error('No model is loaded at localhost:8080')
    return id
}

const messageFrom = (value: unknown): ChatMessage => {
    if (typeof value !== 'object' || value === null)
        throw new Error('Qwen returned an invalid response')
    const choices = (value as Record<string, unknown>)['choices']
    if (!Array.isArray(choices)) throw new Error('Qwen returned no choices')
    const first: unknown = choices[0]
    if (typeof first !== 'object' || first === null) throw new Error('Qwen returned no message')
    const message = (first as Record<string, unknown>)['message']
    if (typeof message !== 'object' || message === null) throw new Error('Qwen returned no message')
    return message as ChatMessage
}

const tokenLimit = (complexity: GenerationRequest['complexity']): number =>
    ({simple: 5120, medium: 7168, complex: 6144})[complexity]

export const qwenGenerator = (baseUrl = BASE_URL, requester: Fetcher = fetch): Generator => {
    let knownModel: string | undefined
    const model = async (signal?: AbortSignal): Promise<string> => {
        if (knownModel) return knownModel
        const response = await requester(`${baseUrl}/v1/models`, {
            headers: {Accept: 'application/json'},
            ...(signal ? {signal} : {})
        })
        knownModel = modelFrom(await responseJson(response))
        return knownModel
    }

    const generate = async (
        request: GenerationRequest,
        signal: AbortSignal
    ): Promise<GeneratedCandidate> => {
        const selectedModel = await model(signal)
        const messages: ChatMessage[] = [
            {role: 'system', content: SYSTEM_PROMPT},
            {role: 'user', content: userPrompt(request.prompt, request.complexity)}
        ]
        let lastError = 'model returned no tool call'
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
                const response = await requester(`${baseUrl}/v1/chat/completions`, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', Accept: 'application/json'},
                    signal,
                    body: JSON.stringify({
                        model: selectedModel,
                        messages,
                        reasoning_effort: 'medium',
                        enable_thinking: true,
                        chat_template_kwargs: {enable_thinking: true},
                        max_tokens: tokenLimit(request.complexity),
                        seed: request.seed,
                        temperature: 0,
                        tools: [EDIT_TOOL],
                        tool_choice: FORCED_EDIT
                    })
                })
                const message = messageFrom(await responseJson(response))
                messages.push(message)
                const call = message.tool_calls?.[0]
                if (!call?.function?.arguments) {
                    lastError = 'model returned no tool call'
                    messages.push({
                        role: 'user',
                        content: 'Call apply_voxel_edits now; do not answer in prose.'
                    })
                    continue
                }
                try {
                    const parsed: unknown = JSON.parse(call.function.arguments)
                    const volume = applyVoxelEdits(parsed)
                    return {volume, prompt: request.prompt.trim(), attempts: attempt}
                } catch (error) {
                    lastError = error instanceof Error ? error.message : String(error)
                    messages.push({
                        role: 'tool',
                        tool_call_id: call.id ?? `attempt-${String(attempt)}`,
                        name: 'apply_voxel_edits',
                        content: JSON.stringify({
                            status: 'rejected',
                            atomic: true,
                            scene_unchanged: true,
                            error: lastError
                        })
                    })
                    messages.push({role: 'user', content: correctionPrompt})
                }
            } catch (error) {
                if (
                    signal.aborted
                    || (error instanceof DOMException && error.name === 'AbortError')
                ) {
                    throw error
                }
                lastError = error instanceof Error ? error.message : String(error)
                messages.push({
                    role: 'user',
                    content: `The previous request failed before an edit could be applied: ${lastError}. Try the tool call again.`
                })
            }
        }
        throw new Error(`Failed after 3 attempts: ${lastError}`)
    }
    return {model, generate}
}
