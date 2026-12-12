import {expect, test} from 'bun:test'
import {voxelAt} from '../render/volume'
import {applyVoxelEdits, readEdits} from './scene'

test('materials, fills, clears and voxels land in that order on a 32-cube', () => {
    const volume = applyVoxelEdits({
        materials: [
            {name: 'red', color: '#ff0000'},
            {name: 'white', color: 'ffffff'}
        ],
        fills: [{min: [4, 10, 0], max: [27, 12, 12], material: 'red'}],
        clears: [{min: [11, 11, 11], max: [11, 11, 11]}],
        voxels: [[11, 11, 11, 'white']]
    })

    expect([volume.sx, volume.sy, volume.sz]).toEqual([32, 32, 32])
    expect(voxelAt(volume, 10, 10, 10)).toBe(1)
    expect(voxelAt(volume, 11, 11, 11)).toBe(2)
    expect(volume.palette.slice(4, 12)).toEqual(
        Uint8Array.from([255, 0, 0, 255, 255, 255, 255, 255])
    )
    expect(volume.owner.filter(value => value === 1)).toHaveLength(24 * 3 * 13)
})

test('a disconnected tool batch is rejected whole', () => {
    expect(() =>
        applyVoxelEdits({
            materials: [{name: 'stone', color: '#888888'}],
            fills: [
                {min: [1, 1, 1], max: [2, 2, 2], material: 'stone'},
                {min: [20, 20, 20], max: [21, 21, 21], material: 'stone'}
            ]
        })
    ).toThrow('2 disconnected components')
})

test('a model that does not span 24 cells on some axis is rejected', () => {
    expect(() =>
        applyVoxelEdits({
            materials: [{name: 'stone', color: '#888888'}],
            fills: [{min: [10, 10, 10], max: [21, 12, 12], material: 'stone'}]
        })
    ).toThrow('spans only 12 cells')
})

test('a floating model is dropped so its lowest voxel sits on the floor', () => {
    const volume = applyVoxelEdits({
        materials: [{name: 'stone', color: '#888888'}],
        fills: [{min: [2, 2, 5], max: [27, 4, 8], material: 'stone'}]
    })
    expect(voxelAt(volume, 2, 2, 0)).toBe(1)
    expect(voxelAt(volume, 27, 4, 3)).toBe(1)
    expect(voxelAt(volume, 2, 2, 4)).toBe(0)
    expect(volume.owner.filter(value => value === 1)).toHaveLength(26 * 3 * 4)
})

test('coordinates are JSON integers in 0..31 and boxes cannot run backwards', () => {
    expect(() => readEdits({fills: [{min: [0, 0, 0.5], max: [1, 1, 1], material: 'x'}]})).toThrow(
        'JSON integers'
    )
    expect(() => readEdits({clears: [{min: [0, 0, 0], max: [32, 1, 1]}]})).toThrow(
        'outside the 0..31 grid'
    )
    expect(() => readEdits({clears: [{min: [2, 0, 0], max: [1, 1, 1]}]})).toThrow(
        'max must be >= min'
    )
})

test('operation limits and unknown materials are enforced before a volume is returned', () => {
    expect(() => readEdits({fills: Array.from({length: 81}, () => ({}))})).toThrow()
    expect(() =>
        applyVoxelEdits({
            materials: [{name: 'known', color: '#000000'}],
            fills: [{min: [0, 0, 0], max: [1, 1, 1], material: 'missing'}]
        })
    ).toThrow("unknown material 'missing'")
})
