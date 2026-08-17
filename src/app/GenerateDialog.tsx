import {Button} from '@astryxdesign/core/Button'
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog'
import {NumberInput} from '@astryxdesign/core/NumberInput'
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl'
import {Slider} from '@astryxdesign/core/Slider'
import {Text} from '@astryxdesign/core/Text'
import {TextArea} from '@astryxdesign/core/TextArea'
import {useEffect, useMemo, useRef, useState} from 'react'
import {eightDirections} from '../doc/cameras'
import {generateBatch} from '../gen/batch'
import {qwenGenerator} from '../gen/client'
import {
    MAX_PROMPT_IMAGES,
    preparePromptImage,
    PROMPT_IMAGE_ACCEPT,
    promptImageError,
    type PreparedPromptImage
} from '../gen/images'
import type {CandidateResult, Complexity, GeneratedCandidate, Generator} from '../gen/types'
import {Thumbnail} from './Thumbnail'

const LOCAL_QWEN = qwenGenerator()
const COMPLEXITIES: readonly Complexity[] = ['simple', 'medium', 'complex']

type CandidateState = {readonly status: 'pending'} | {readonly status: 'running'} | CandidateResult
type DialogImage = PreparedPromptImage & {readonly id: number}

const aborted = (error: unknown): boolean =>
    error instanceof DOMException && error.name === 'AbortError'

const Candidate = ({
    index,
    state,
    onAccept
}: {
    index: number
    state: CandidateState
    onAccept: (candidate: GeneratedCandidate) => void
}) => {
    if (state.status === 'pending' || state.status === 'running') {
        return (
            <div
                className='generate-candidate generate-waiting'
                data-status={state.status}
            >
                <div className='generate-placeholder' />
                <Text type='supporting'>
                    {state.status === 'running' ? 'Generating…' : `Candidate ${String(index + 1)}`}
                </Text>
            </div>
        )
    }
    if (state.status === 'failed') {
        return (
            <div
                className='generate-candidate generate-failed'
                data-status='failed'
            >
                <Text type='body'>Candidate {String(index + 1)} failed</Text>
                <Text
                    type='supporting'
                    color='disabled'
                >
                    {state.failure.error}
                </Text>
            </div>
        )
    }
    const camera = eightDirections(state.candidate.volume).find(view => view.name === 'Front Left')
    if (!camera) throw new Error('the eight-direction ring has no Front Left camera')
    return (
        <button
            type='button'
            className='generate-candidate generate-completed'
            data-status='completed'
            aria-label={`Use candidate ${String(index + 1)}`}
            onClick={() => {
                onAccept(state.candidate)
            }}
        >
            {/* The same shot-in-a-well the views strip draws, so a candidate reads as a tile. */}
            <span className='view-shot'>
                <Thumbnail
                    volume={state.candidate.volume}
                    camera={camera.camera}
                    size={128}
                    className='generate-thumbnail'
                />
            </span>
            <Text
                type='supporting'
                maxLines={1}
            >
                Candidate {String(index + 1)}
            </Text>
            <Text
                type='supporting'
                color='disabled'
            >
                {state.candidate.attempts === 1 ?
                    '1 attempt'
                :   `${String(state.candidate.attempts)} attempts`}
            </Text>
        </button>
    )
}

export const GenerateDialog = ({
    onClose,
    onAccept,
    generator = LOCAL_QWEN
}: {
    onClose: () => void
    onAccept: (candidate: GeneratedCandidate) => void
    generator?: Generator | undefined
}) => {
    const [prompt, setPrompt] = useState('')
    const [count, setCount] = useState(1)
    const [complexity, setComplexity] = useState<Complexity>('medium')
    const [model, setModel] = useState<string>()
    const [serverError, setServerError] = useState<string>()
    const [imageError, setImageError] = useState<string>()
    const [candidates, setCandidates] = useState<readonly CandidateState[]>([])
    const [generating, setGenerating] = useState(false)
    const [analyzing, setAnalyzing] = useState(false)
    const [preparing, setPreparing] = useState(false)
    const [images, setImages] = useState<readonly DialogImage[]>([])
    const [previousPrompt, setPreviousPrompt] = useState<string>()
    const controller = useRef<AbortController | undefined>(undefined)
    const input = useRef<HTMLInputElement | null>(null)
    const nextImageId = useRef(1)
    const busy = generating || analyzing

    const stop = (): void => {
        controller.current?.abort()
        controller.current = undefined
    }

    useEffect(() => {
        const probe = new AbortController()
        controller.current = probe
        void generator.model(probe.signal).then(
            name => {
                setModel(name)
                setServerError(undefined)
            },
            (error: unknown) => {
                if (!aborted(error)) {
                    setServerError(error instanceof Error ? error.message : String(error))
                }
            }
        )
        return () => {
            probe.abort()
        }
    }, [generator])

    const ready = prompt.trim().length > 0 && model !== undefined && !busy && !preparing
    const analysisReady = images.length > 0 && model !== undefined && !busy && !preparing
    const resultCount = useMemo(
        () => candidates.filter(candidate => candidate.status === 'completed').length,
        [candidates]
    )

    const close = (): void => {
        stop()
        onClose()
    }

    const addImages = async (files: readonly File[]): Promise<void> => {
        if (busy || preparing || files.length === 0) return
        const room = MAX_PROMPT_IMAGES - images.length
        if (room <= 0) {
            setImageError(`A maximum of ${String(MAX_PROMPT_IMAGES)} images can be added.`)
            return
        }
        const errors: string[] = []
        const eligible: File[] = []
        for (const file of files) {
            const invalid = promptImageError(file)
            if (invalid) errors.push(invalid)
            else if (eligible.length < room) eligible.push(file)
            else
                errors.push(
                    `${file.name}: the ${String(MAX_PROMPT_IMAGES)}-image limit was reached.`
                )
        }
        setPreparing(true)
        const prepared: DialogImage[] = []
        for (const file of eligible) {
            try {
                prepared.push({...(await preparePromptImage(file)), id: nextImageId.current})
                nextImageId.current += 1
            } catch (error) {
                errors.push(error instanceof Error ? error.message : String(error))
            }
        }
        setImages(current => [...current, ...prepared])
        setImageError(errors.length > 0 ? errors.join(' ') : undefined)
        setPreparing(false)
    }

    const startAnalysis = (): void => {
        if (!analysisReady) return
        stop()
        const active = new AbortController()
        controller.current = active
        setAnalyzing(true)
        setServerError(undefined)
        void generator
            .analyze(
                {
                    images: images.map(image => ({name: image.name, url: image.url})),
                    guidance: prompt,
                    complexity
                },
                active.signal
            )
            .then(
                result => {
                    if (active.signal.aborted) return
                    setPreviousPrompt(prompt)
                    setPrompt(result.prompt)
                    setCandidates([])
                    setAnalyzing(false)
                    controller.current = undefined
                },
                (error: unknown) => {
                    if (aborted(error) || active.signal.aborted) return
                    setServerError(error instanceof Error ? error.message : String(error))
                    setAnalyzing(false)
                    controller.current = undefined
                }
            )
    }

    const stopAnalysis = (): void => {
        stop()
        setAnalyzing(false)
    }

    const start = (): void => {
        if (!ready) return
        stop()
        const active = new AbortController()
        controller.current = active
        setGenerating(true)
        setCandidates(Array.from({length: count}, () => ({status: 'pending'}) as const))
        const markRunning = (index: number): void => {
            setCandidates(current =>
                current.map((candidate, at) => (at === index ? {status: 'running'} : candidate))
            )
        }
        markRunning(0)
        void generateBatch(generator, {
            prompt: prompt.trim(),
            complexity,
            count,
            signal: active.signal,
            onResult: (index, result) => {
                setCandidates(current =>
                    current.map((candidate, at) => (at === index ? result : candidate))
                )
                if (index + 1 < count) markRunning(index + 1)
            }
        }).then(
            () => {
                setGenerating(false)
                controller.current = undefined
            },
            (error: unknown) => {
                if (aborted(error)) return
                setServerError(error instanceof Error ? error.message : String(error))
                setGenerating(false)
                controller.current = undefined
            }
        )
    }

    return (
        <Dialog
            isOpen
            purpose='form'
            width={760}
            onOpenChange={open => {
                if (!open) close()
            }}
        >
            <DialogHeader
                title='Generate a model'
                subtitle='Qwen builds independent candidates in a strict 32 × 32 × 32 voxel grid.'
                onOpenChange={open => {
                    if (!open) close()
                }}
            />

            <div
                className='generate'
                data-testid='generate-dialog'
            >
                <section className='generate-images'>
                    <div className='generate-images-heading'>
                        {/*
                         * Label over description, the way astryx stacks them on the Prompt field
                         * below. Side by side in one line they read as a single sentence.
                         */}
                        <div className='generate-field-head'>
                            <Text type='body'>Reference images</Text>
                            <Text
                                type='supporting'
                                color='disabled'
                            >
                                Add up to 8 views. PNG, JPEG, or WebP; 10 MB each.
                            </Text>
                        </div>
                        {images.length > 0 && (
                            <Button
                                label='Add images'
                                variant='ghost'
                                size='sm'
                                isDisabled={busy || preparing || images.length >= MAX_PROMPT_IMAGES}
                                onClick={() => {
                                    input.current?.click()
                                }}
                            />
                        )}
                    </div>
                    <input
                        ref={input}
                        className='generate-file-input'
                        type='file'
                        accept={PROMPT_IMAGE_ACCEPT}
                        multiple
                        aria-label='Reference images'
                        onChange={event => {
                            const files = Array.from(event.currentTarget.files ?? [])
                            event.currentTarget.value = ''
                            void addImages(files)
                        }}
                    />
                    <button
                        type='button'
                        className='generate-drop'
                        disabled={busy || preparing || images.length >= MAX_PROMPT_IMAGES}
                        onClick={() => {
                            input.current?.click()
                        }}
                        onDragOver={event => {
                            event.preventDefault()
                        }}
                        onDrop={event => {
                            event.preventDefault()
                            void addImages(Array.from(event.dataTransfer.files))
                        }}
                    >
                        <span>
                            {preparing ? 'Preparing images…' : 'Drop reference images here'}
                        </span>
                        <span className='generate-drop-supporting'>
                            {images.length > 0 ?
                                `${String(images.length)} of ${String(MAX_PROMPT_IMAGES)} added`
                            :   'or click to choose files'}
                        </span>
                    </button>
                    {images.length > 0 && (
                        <div
                            className='generate-image-grid'
                            aria-label='Reference image previews'
                        >
                            {images.map(image => (
                                <figure
                                    key={image.id}
                                    className='generate-image'
                                >
                                    <img
                                        src={image.url}
                                        alt={image.name}
                                    />
                                    <figcaption title={image.name}>{image.name}</figcaption>
                                    <button
                                        type='button'
                                        aria-label={`Remove ${image.name}`}
                                        disabled={busy || preparing}
                                        onClick={() => {
                                            setImages(current =>
                                                current.filter(item => item.id !== image.id)
                                            )
                                            setImageError(undefined)
                                        }}
                                    >
                                        ×
                                    </button>
                                </figure>
                            ))}
                        </div>
                    )}
                    {imageError && (
                        <Text
                            type='supporting'
                            color='primary'
                        >
                            {imageError}
                        </Text>
                    )}
                    <div className='generate-image-actions'>
                        <Button
                            label={analyzing ? 'Analyzing…' : 'Analyze images'}
                            variant='secondary'
                            size='sm'
                            isDisabled={!analysisReady}
                            onClick={startAnalysis}
                        />
                        {previousPrompt !== undefined && !analyzing && (
                            <Button
                                label='Restore previous prompt'
                                variant='ghost'
                                size='sm'
                                isDisabled={generating}
                                onClick={() => {
                                    setPrompt(previousPrompt)
                                    setPreviousPrompt(undefined)
                                }}
                            />
                        )}
                    </div>
                </section>

                <TextArea
                    label='Prompt'
                    description='Describe one object and the silhouette, parts, colours, and orientation that identify it.'
                    value={prompt}
                    rows={4}
                    isDisabled={busy || preparing}
                    onChange={setPrompt}
                    placeholder='A compact red race car with four attached wheels, dark windows, headlights, and a rear spoiler…'
                />

                <div className='generate-controls'>
                    <Slider
                        label='Candidates'
                        min={1}
                        max={12}
                        step={1}
                        value={count}
                        isDisabled={busy || preparing}
                        valueDisplay='text'
                        formatValue={value => String(value)}
                        onChange={setCount}
                    />
                    {/*
                     * Three named steps, so a segmented control and not a slider — astryx's own
                     * Slider guidance says a step size that leaves only a few positions belongs in
                     * a SegmentedControl, and the slider spelled its value twice: once as a mark
                     * under the track and once as the text beside it.
                     */}
                    <div className='generate-field'>
                        <Text
                            type='supporting'
                            color='disabled'
                        >
                            Complexity
                        </Text>
                        <SegmentedControl
                            label='Complexity'
                            size='sm'
                            layout='fill'
                            value={complexity}
                            isDisabled={busy || preparing}
                            onChange={chosen => {
                                setComplexity(chosen as Complexity)
                            }}
                        >
                            {COMPLEXITIES.map(name => (
                                <SegmentedControlItem
                                    key={name}
                                    value={name}
                                    label={name}
                                />
                            ))}
                        </SegmentedControl>
                    </div>
                    <NumberInput
                        label='Temperature'
                        value={0}
                        size='sm'
                        isDisabled
                        disabledMessage='Fixed at zero while the generation pipeline is validated.'
                        onChange={() => undefined}
                    />
                </div>

                <Text
                    type='supporting'
                    color={serverError ? 'primary' : 'disabled'}
                >
                    {serverError
                        ?? (model ? `Ready: ${model}` : 'Connecting to Qwen at localhost:8080…')}
                </Text>

                {candidates.length > 0 && (
                    <div
                        className='generate-candidates'
                        aria-label='Generated candidates'
                    >
                        {candidates.map((candidate, index) => (
                            <Candidate
                                key={index}
                                index={index}
                                state={candidate}
                                onAccept={accepted => {
                                    stop()
                                    onAccept(accepted)
                                }}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/*
             * Outside the scrolling body, like Export's. Inside it the buttons rolled off the
             * bottom the moment a candidate grid appeared — measured at a 1150 px window, neither
             * Cancel nor Generate was on screen.
             */}
            <div className='generate-foot'>
                {generating && (
                    <Text
                        type='supporting'
                        color='disabled'
                    >
                        {String(resultCount)} of {String(count)} complete
                    </Text>
                )}
                <span className='spacer' />
                <Button
                    label={analyzing ? 'Stop analysis' : 'Cancel'}
                    variant='ghost'
                    size='md'
                    onClick={analyzing ? stopAnalysis : close}
                />
                <Button
                    label={generating ? 'Generating…' : 'Generate'}
                    variant='primary'
                    size='md'
                    isDisabled={!ready}
                    onClick={start}
                />
            </div>
        </Dialog>
    )
}
