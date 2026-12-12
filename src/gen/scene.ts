import {createVolume, voxelIndex, type Volume} from '../render/volume'

type Cell = readonly [number, number, number]

interface MaterialEdit {
    readonly name: string
    readonly color: string
}

interface FillEdit {
    readonly min: Cell
    readonly max: Cell
    readonly material: string
}

interface ClearEdit {
    readonly min: Cell
    readonly max: Cell
}

interface Edits {
    readonly materials: readonly MaterialEdit[]
    readonly fills: readonly FillEdit[]
    readonly clears: readonly ClearEdit[]
    readonly voxels: readonly (readonly [number, number, number, string])[]
}

const record = (value: unknown, label: string): Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${label} must be an object`)
    }
    return value as Record<string, unknown>
}

const only = (value: Record<string, unknown>, keys: readonly string[], label: string): void => {
    const actual = Object.keys(value)
    if (actual.some(key => !keys.includes(key)) || keys.some(key => !(key in value))) {
        throw new Error(`${label} requires only ${keys.join(', ')}`)
    }
}

const array = (value: unknown, label: string): readonly unknown[] => {
    if (!Array.isArray(value)) throw new Error(`${label} must be an array`)
    return value
}

const cell = (value: unknown, label: string): Cell => {
    const items = array(value, label)
    const x = items[0]
    const y = items[1]
    const z = items[2]
    if (
        items.length !== 3
        || typeof x !== 'number'
        || typeof y !== 'number'
        || typeof z !== 'number'
        || !Number.isInteger(x)
        || !Number.isInteger(y)
        || !Number.isInteger(z)
    ) {
        throw new Error(`${label} must contain exactly three JSON integers`)
    }
    if (x < 0 || y < 0 || z < 0 || x > 31 || y > 31 || z > 31) {
        throw new Error(`${label} is outside the 0..31 grid`)
    }
    return [x, y, z]
}

const text = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} must be text`)
    return value
}

const material = (value: unknown, index: number): MaterialEdit => {
    const item = record(value, `material ${String(index)}`)
    only(item, ['name', 'color'], `material ${String(index)}`)
    const name = text(item['name'], `material ${String(index)} name`)
    if (name === '0') throw new Error("material names cannot be '0'")
    const color = text(item['color'], `material ${String(index)} color`)
    if (!/^#?[0-9a-f]{6}$/i.test(color)) throw new Error(`invalid RGB colour: ${color}`)
    return {name, color: color.startsWith('#') ? color : `#${color}`}
}

const fill = (value: unknown, index: number): FillEdit => {
    const item = record(value, `fill ${String(index)}`)
    only(item, ['min', 'max', 'material'], `fill ${String(index)}`)
    const min = cell(item['min'], `fill ${String(index)} min`)
    const max = cell(item['max'], `fill ${String(index)} max`)
    if (max.some((coordinate, axis) => coordinate < (min[axis] ?? 0))) {
        throw new Error(`fill ${String(index)} max must be >= min`)
    }
    return {min, max, material: text(item['material'], `fill ${String(index)} material`)}
}

const clear = (value: unknown, index: number): ClearEdit => {
    const item = record(value, `clear ${String(index)}`)
    only(item, ['min', 'max'], `clear ${String(index)}`)
    const min = cell(item['min'], `clear ${String(index)} min`)
    const max = cell(item['max'], `clear ${String(index)} max`)
    if (max.some((coordinate, axis) => coordinate < (min[axis] ?? 0))) {
        throw new Error(`clear ${String(index)} max must be >= min`)
    }
    return {min, max}
}

const voxel = (value: unknown, index: number): readonly [number, number, number, string] => {
    const item = array(value, `voxel ${String(index)}`)
    if (item.length !== 4) throw new Error(`voxel ${String(index)} must be [x,y,z,material]`)
    const [x, y, z] = cell(item.slice(0, 3), `voxel ${String(index)}`)
    return [x, y, z, text(item[3], `voxel ${String(index)} material`)]
}

export const readEdits = (value: unknown): Edits => {
    const source = record(value, 'edit batch')
    const allowed = ['materials', 'fills', 'clears', 'voxels']
    const unknown = Object.keys(source).filter(key => !allowed.includes(key))
    if (unknown.length) throw new Error(`unknown edit fields: ${unknown.join(', ')}`)
    const rawMaterials = array(source['materials'] ?? [], 'materials')
    const rawFills = array(source['fills'] ?? [], 'fills')
    const rawClears = array(source['clears'] ?? [], 'clears')
    const rawVoxels = array(source['voxels'] ?? [], 'voxels')
    if (rawMaterials.length > 255) throw new Error('the palette exceeds 255 materials')
    if (rawFills.length > 80 || rawClears.length > 80 || rawVoxels.length > 512) {
        throw new Error('edit batch exceeds safety limits')
    }
    const materials = rawMaterials.map(material)
    const fills = rawFills.map(fill)
    const clears = rawClears.map(clear)
    const voxels = rawVoxels.map(voxel)
    return {materials, fills, clears, voxels}
}

const rgb = (hex: string): readonly [number, number, number] => {
    const value = Number.parseInt(hex.replace('#', ''), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

const components = (volume: Volume): number => {
    const remaining = new Set<number>()
    for (let index = 0; index < volume.data.length; index += 1) {
        if ((volume.data[index] ?? 0) !== 0) remaining.add(index)
    }
    let count = 0
    while (remaining.size) {
        count += 1
        const first = remaining.values().next().value
        if (first === undefined) return count
        remaining.delete(first)
        const queue = [first]
        for (const index of queue) {
            const z = Math.floor(index / (volume.sx * volume.sy))
            const rest = index - z * volume.sx * volume.sy
            const y = Math.floor(rest / volume.sx)
            const x = rest % volume.sx
            const neighbours = [
                x > 0 ? index - 1 : -1,
                x + 1 < volume.sx ? index + 1 : -1,
                y > 0 ? index - volume.sx : -1,
                y + 1 < volume.sy ? index + volume.sx : -1,
                z > 0 ? index - volume.sx * volume.sy : -1,
                z + 1 < volume.sz ? index + volume.sx * volume.sy : -1
            ]
            for (const neighbour of neighbours) {
                if (remaining.delete(neighbour)) queue.push(neighbour)
            }
        }
    }
    return count
}

/** A small model wastes the grid; the prompt asks for this, and the validator holds it. */
export const MIN_SPAN = 24

const longestSpan = (volume: Volume): number => {
    const min = [volume.sx, volume.sy, volume.sz]
    const max = [-1, -1, -1]
    for (let z = 0; z < volume.sz; z += 1)
        for (let y = 0; y < volume.sy; y += 1)
            for (let x = 0; x < volume.sx; x += 1) {
                if (volume.data[voxelIndex(volume, x, y, z)] === 0) continue
                const at = [x, y, z]
                for (let axis = 0; axis < 3; axis += 1) {
                    const value = at[axis] ?? 0
                    if (value < (min[axis] ?? 0)) min[axis] = value
                    if (value > (max[axis] ?? 0)) max[axis] = value
                }
            }
    return Math.max(...max.map((value, axis) => value - (min[axis] ?? 0) + 1))
}

/** The model sits on the floor: shift it down so its lowest voxel lands on z = 0. */
const ground = (volume: Volume): void => {
    const layer = volume.sx * volume.sy
    let lowest = 0
    while (
        lowest < volume.sz
        && !volume.data.subarray(lowest * layer, (lowest + 1) * layer).some(value => value !== 0)
    ) {
        lowest += 1
    }
    if (lowest === 0 || lowest >= volume.sz) return
    volume.data.copyWithin(0, lowest * layer)
    volume.data.fill(0, (volume.sz - lowest) * layer)
}

/** Parse, apply in the benchmark's exact order, then expose the volume only after every check. */
export const applyVoxelEdits = (input: unknown): Volume => {
    const edits = readEdits(input)
    const volume = createVolume(32, 32, 32)
    const indices = new Map<string, number>()
    for (const item of edits.materials) {
        let index = indices.get(item.name)
        if (index === undefined) {
            index = indices.size + 1
            indices.set(item.name, index)
        }
        const [r, g, b] = rgb(item.color)
        volume.palette.set([r, g, b, 255], index * 4)
    }
    const paint = (min: Cell, max: Cell, paletteIndex: number): void => {
        for (let z = min[2]; z <= max[2]; z += 1)
            for (let y = min[1]; y <= max[1]; y += 1)
                for (let x = min[0]; x <= max[0]; x += 1)
                    volume.data[voxelIndex(volume, x, y, z)] = paletteIndex
    }
    for (const item of edits.fills) {
        const index = indices.get(item.material)
        if (index === undefined) throw new Error(`unknown material '${item.material}'`)
        paint(item.min, item.max, index)
    }
    for (const item of edits.clears) paint(item.min, item.max, 0)
    for (const [x, y, z, name] of edits.voxels) {
        const index = indices.get(name)
        if (index === undefined) throw new Error(`unknown material '${name}'`)
        volume.data[voxelIndex(volume, x, y, z)] = index
    }
    let voxels = 0
    for (const paletteIndex of volume.data) if (paletteIndex !== 0) voxels += 1
    if (voxels === 0) throw new Error('the resulting scene is empty')
    const count = components(volume)
    if (count !== 1) {
        throw new Error(
            `the resulting model has ${String(count)} disconnected components; it must remain one connected voxel model`
        )
    }
    const span = longestSpan(volume)
    if (span < MIN_SPAN) {
        throw new Error(
            `the model spans only ${String(span)} cells on its longest axis; it must span at least ${String(MIN_SPAN)} of the 32 cells, so scale it up`
        )
    }
    ground(volume)
    for (const [index, paletteIndex] of volume.data.entries()) {
        if (paletteIndex !== 0) volume.owner[index] = 1
    }
    return volume
}
