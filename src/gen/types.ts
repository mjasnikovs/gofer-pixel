import type {Volume} from '../render/volume'

export type Complexity = 'simple' | 'medium' | 'complex'

export interface GenerationRequest {
    readonly prompt: string
    readonly complexity: Complexity
    readonly seed: number
}

export interface GeneratedCandidate {
    readonly volume: Volume
    readonly prompt: string
    readonly attempts: number
}

export interface CandidateFailure {
    readonly error: string
    readonly attempts: number
}

export type CandidateResult =
    | {readonly status: 'completed'; readonly candidate: GeneratedCandidate}
    | {readonly status: 'failed'; readonly failure: CandidateFailure}

export interface Generator {
    readonly model: (signal?: AbortSignal) => Promise<string>
    readonly generate: (
        request: GenerationRequest,
        signal: AbortSignal
    ) => Promise<GeneratedCandidate>
}
