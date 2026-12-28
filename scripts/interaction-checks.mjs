/* global document, window */
import assert from 'node:assert/strict'

export async function checkViewport(page, width) {
  // Classic scrollbars reserve a gutter even when the page currently fits.
  const { viewport, available, content } = await page.evaluate(() => ({
    viewport: window.innerWidth,
    available: document.documentElement.offsetWidth,
    content: document.documentElement.scrollWidth,
  }))
  assert.equal(viewport, width)
  assert.equal(content, available, 'Horizontal overflow at ' + width + 'px')
}

async function centeredBox(control) {
  await control.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await control.boundingBox()
  assert.ok(box)
  return box
}

export async function checkBox(control, before) {
  const after = await control.boundingBox()
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(after && Math.abs(after[key] - before[key]) < 1, control + ' moved: ' + JSON.stringify({ before, after }))
  }
}

export async function checkDisclosure(summary) {
  const box = await centeredBox(summary)
  const opened = () => summary.evaluate(el => el.parentElement.open)
  const initial = await opened()
  for (const expected of [!initial, initial]) {
    await summary.click()
    assert.equal(await opened(), expected)
    await checkBox(summary, box)
  }
}

export async function checkDrag(range) {
  const box = await centeredBox(range)
  const mouse = range.page().mouse
  const y = box.y + box.height / 2
  const max = Number(await range.getAttribute('max'))
  await range.press('End')
  assert.equal(Number(await range.inputValue()), max)
  await checkBox(range, box)
  await mouse.move(box.x + box.width - 9, y)
  await mouse.down()
  let value = max
  try {
    for (const fraction of [0.85, 0.7, 0.5, 0.25, 0]) {
      await mouse.move(box.x + box.width * fraction, y, { steps: 3 })
      const current = Number(await range.inputValue())
      assert.ok(current < value, range + ' must follow the pointer')
      assert.equal(Number(await range.getAttribute('max')), max)
      await checkBox(range, box)
      value = current
    }
  } finally {
    await mouse.up()
  }
  assert.equal(Number(await range.inputValue()), value, 'Release changed the last input')
  assert.equal(value, Number(await range.getAttribute('min')), 'The thumb did not reach the left edge')
  await checkBox(range, box)
}
