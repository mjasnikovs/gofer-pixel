export const EDIT_TOOL = {
    type: 'function',
    function: {
        name: 'apply_voxel_edits',
        description:
            'Apply a batch of palette, inclusive fill/clear-box, and individual-voxel operations in order.',
        parameters: {
            type: 'object',
            properties: {
                materials: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {name: {type: 'string'}, color: {type: 'string'}},
                        required: ['name', 'color'],
                        additionalProperties: false
                    }
                },
                fills: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            min: {
                                type: 'array',
                                items: {type: 'integer'},
                                minItems: 3,
                                maxItems: 3
                            },
                            max: {
                                type: 'array',
                                items: {type: 'integer'},
                                minItems: 3,
                                maxItems: 3
                            },
                            material: {type: 'string'}
                        },
                        required: ['min', 'max', 'material'],
                        additionalProperties: false
                    }
                },
                clears: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            min: {
                                type: 'array',
                                items: {type: 'integer'},
                                minItems: 3,
                                maxItems: 3
                            },
                            max: {
                                type: 'array',
                                items: {type: 'integer'},
                                minItems: 3,
                                maxItems: 3
                            }
                        },
                        required: ['min', 'max'],
                        additionalProperties: false
                    }
                },
                voxels: {
                    type: 'array',
                    items: {type: 'array', minItems: 4, maxItems: 4}
                }
            },
            additionalProperties: false
        }
    }
} as const

/** llama.cpp accepts the string modes auto/none/required, not OpenAI's named-tool object. */
export const FORCED_EDIT = 'required' as const

export const PROMPT_TOOL = {
    type: 'function',
    function: {
        name: 'set_generation_prompt',
        description: 'Return the single image-informed prompt to use for voxel generation.',
        parameters: {
            type: 'object',
            properties: {prompt: {type: 'string'}},
            required: ['prompt'],
            additionalProperties: false
        }
    }
} as const
