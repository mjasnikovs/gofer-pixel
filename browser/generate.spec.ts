import {expect, test} from '@playwright/test'
import {ready} from './driver'

test('the real browser reaches Qwen, previews Front Left, and accepts a 32-cube document', async ({
    page
}) => {
    let request: Record<string, unknown> | undefined
    await page.route('http://localhost:8080/v1/models', async route => {
        await route.fulfill({
            contentType: 'application/json',
            headers: {'Access-Control-Allow-Origin': '*'},
            body: JSON.stringify({data: [{id: 'Qwen-browser-test'}]})
        })
    })
    await page.route('http://localhost:8080/v1/chat/completions', async route => {
        request = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
            contentType: 'application/json',
            headers: {'Access-Control-Allow-Origin': '*'},
            body: JSON.stringify({
                choices: [
                    {
                        message: {
                            role: 'assistant',
                            content: null,
                            tool_calls: [
                                {
                                    id: 'browser-tool',
                                    type: 'function',
                                    function: {
                                        name: 'apply_voxel_edits',
                                        arguments: JSON.stringify({
                                            materials: [
                                                {name: 'red', color: '#cc3322'},
                                                {name: 'green', color: '#228844'}
                                            ],
                                            fills: [
                                                {
                                                    min: [10, 10, 5],
                                                    max: [20, 20, 15],
                                                    material: 'red'
                                                },
                                                {
                                                    min: [15, 15, 16],
                                                    max: [16, 16, 18],
                                                    material: 'green'
                                                }
                                            ]
                                        })
                                    }
                                }
                            ]
                        }
                    }
                ]
            })
        })
    })

    await ready(page)
    await page.getByRole('button', {name: 'Main menu'}).click()
    await page.getByRole('menuitem', {name: 'Generate a model…'}).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Ready: Qwen-browser-test')
    await expect(dialog.getByRole('slider', {name: 'Candidates'})).toHaveAttribute(
        'aria-valuenow',
        '1'
    )
    await expect(dialog.getByRole('slider', {name: 'Complexity'})).toHaveAttribute(
        'aria-valuetext',
        'medium'
    )
    await expect(dialog.getByRole('spinbutton', {name: 'Temperature'})).toHaveValue('0')

    await dialog.getByRole('textbox', {name: 'Prompt'}).fill('Create a red apple with one leaf')
    await dialog.getByRole('button', {name: 'Generate', exact: true}).click()
    const candidate = dialog.getByRole('button', {name: 'Use candidate 1'})
    await expect(candidate).toBeVisible()
    await expect(candidate.locator('canvas.generate-thumbnail')).toHaveAttribute(
        'data-pixels',
        '128x128'
    )
    await candidate.click()

    const state = await page.evaluate(() => {
        const current = window.goferPixel.state as unknown as {
            doc: {name: string; dirty: boolean}
            prompt: string
            volume: {sx: number; sy: number; sz: number; data: Uint8Array}
            objects: {list: {name: string}[]}
        }
        return {
            name: current.doc.name,
            dirty: current.doc.dirty,
            prompt: current.prompt,
            size: [current.volume.sx, current.volume.sy, current.volume.sz],
            filled: current.volume.data.reduce((count, value) => count + (value === 0 ? 0 : 1), 0),
            objects: current.objects.list.map(object => object.name)
        }
    })
    expect(state).toEqual({
        name: 'untitled',
        dirty: true,
        prompt: 'Create a red apple with one leaf',
        size: [32, 32, 32],
        filled: 1343,
        objects: ['red apple with one leaf']
    })
    expect(request?.['temperature']).toBe(0)
    expect(request?.['reasoning_effort']).toBe('medium')
    expect(request?.['tool_choice']).toEqual({
        type: 'function',
        function: {name: 'apply_voxel_edits'}
    })
})
