import type {Complexity} from './types'

export const SYSTEM_PROMPT = `You are operating a safe 32x32x32 voxel modeller. The only geometry is
integer voxel cells with coordinates 0..31. x runs left to right in the Front view, y
runs from Back (y=0) to Front (y=31), and z is upward. z=0 is the floor; the model must rest on it, not float. The object's front faces +y. Create exactly the requested object as
one connected, recognizable model with no floor, labels, background, or unrelated
props. Use inclusive axis-aligned fills for deliberate block forms, clears for gaps,
and individual voxels only for small details. Use the grid: the model's longest axis
must span at least 24 cells, leaving only a small empty margin. Every wheel, limb, wing, ornament, leaf, or other part must touch the main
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
Spend detail where it changes silhouette or identity; do not fill the entire grid solid.
Make the model large: its longest axis must span at least 24 of the 32 cells.`

export const correctionPrompt =
    'The validator rejected the batch. Correct the exact error while preserving the requested object, then call the tool again.'

export const IMAGE_PROMPT_SYSTEM = `You write precise prompts for a 32x32x32 voxel modeller from
one or more reference images of the same intended subject. Infer viewing angles automatically and
combine the visible evidence into one coherent object. Describe only the dominant foreground
subject unless the artist's guidance names another target. Infer hidden structure conservatively.
Do not invent unsupported decorations, logos, text, colours, parts, or scenery. Exclude the image
background, floor, shadows, display stand, and unrelated objects. Return exactly one 80-180 word
paragraph through set_generation_prompt. It must state the subject, intended orientation,
proportions, silhouette, connected structural parts, colours, materials, and visible asymmetry that
matter in a low-resolution voxel model. Explicitly say how normally separate wheels, limbs, fins,
wings, ornaments, or similar parts attach to the core with face-contacting axles, struts, roots, or
supports; never merely list them as floating parts. Do not mention references, images, uncertainty,
confidence, instructions, or the analysis process. Output no prose outside the required tool call.`

const DETAIL: Record<Complexity, string> = {
    simple: 'Prioritize the defining silhouette and only essential large parts.',
    medium: 'Balance a clean silhouette with the secondary parts that establish identity.',
    complex: 'Include fine structural and colour details when the images clearly support them.'
}

export const imagePrompt = (guidance: string, complexity: Complexity): string => {
    const hint = guidance.trim()
    return `Target voxel complexity: ${complexity}. ${DETAIL[complexity]}
${hint ? `Artist guidance to follow and expand: ${hint}` : 'No artist guidance was supplied.'}
Inspect all supplied views together. Make every part's attachment path explicit, then call
set_generation_prompt with the finished paragraph.`
}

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
