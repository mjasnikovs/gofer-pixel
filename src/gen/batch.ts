import type {CandidateResult, Complexity, Generator} from './types'

/** One request at a time: the local server was measured with one useful inference slot. */
export const generateBatch = async (
    generator: Generator,
    options: {
        readonly prompt: string
        readonly complexity: Complexity
        readonly count: number
        readonly signal: AbortSignal
        readonly onResult: (index: number, result: CandidateResult) => void
    }
): Promise<void> => {
    for (let index = 0; index < options.count; index += 1) {
        if (options.signal.aborted) throw new DOMException('Generation cancelled', 'AbortError')
        try {
            const candidate = await generator.generate(
                {prompt: options.prompt, complexity: options.complexity, seed: 1001 + index},
                options.signal
            )
            options.onResult(index, {status: 'completed', candidate})
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') throw error
            options.onResult(index, {
                status: 'failed',
                failure: {
                    error: error instanceof Error ? error.message : String(error),
                    attempts: 3
                }
            })
        }
    }
}
