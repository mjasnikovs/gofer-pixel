import type {Complexity} from './types'

export const SYSTEM_PROMPT = `You are operating a safe 32x32x32 voxel modeller. The only geometry is
integer voxel cells with coordinates 0..31. x is horizontal in the Front view, y is
depth from Front toward Back, and z is upward. Create exactly the requested object as
one connected, recognizable model with no floor, labels, background, or unrelated
props. Use inclusive axis-aligned fills for deliberate block forms, clears for gaps,
and individual voxels only for small details. Keep useful empty margin around the
model. Every wheel, limb, wing, ornament, leaf, or other part must touch the main
model through face-connected voxels. Never output Blender code, vertices, faces,
markdown, prose, or JSON outside the required tool call.`

const OPERATIONS: Record<Complexity, string> = {
    simple: '8-18',
    medium: '15-30',
    complex: '25-55'
}

export const userPrompt = (
    prompt: string,
    complexity: Complexity
): string => `Complexity level: ${complexity}.
${prompt.trim()}
Call apply_voxel_edits once with the complete model in the initially empty scene.
Define a deliberate palette and use approximately ${OPERATIONS[complexity]} fill operations.
Spend detail where it changes silhouette or identity; do not fill the entire grid.`

export const correctionPrompt =
    'The validator rejected the batch. Correct the exact error while preserving the requested object, then call the tool again.'

/** A short object-list label, kept directly traceable to what the artist wrote. */
export const nameFromPrompt = (prompt: string): string => {
    const first =
        prompt
            .trim()
            .split(/[.!?\n]/, 1)[0]
            ?.trim() ?? ''
    const named = first.replace(/^(?:create|make|build|generate)\s+(?:(?:a|an|the)\s+)?/i, '')
    const clipped = named.slice(0, 64).trim()
    return clipped || 'Generated model'
}
