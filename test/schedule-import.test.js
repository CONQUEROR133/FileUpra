import { describe, expect, it } from 'vitest'
import { parseScheduleWords, planScheduleImport, wordsFromTsv } from '../src/schedule-import.js'

const month = '2024-02'
const word = (text, x, y, confidence = 98) => ({ text, left: x - 5, top: y - 5, width: 10, height: 10, confidence })
const cells = Array.from({ length: 29 }, (_, day) => word(String(day + 1), 200 + day * 24, 10))
const day = (text, number, y, confidence) => word(text, 200 + (number - 1) * 24, y, confidence)
const name = (y, family = 'Иванов') => [word(family, 42, y), word('Иван', 100, y)]

describe('screenshot schedule OCR import', () => {
  it('uses spatial coordinates for dates; gaps, invalid and uncertain tokens are not changes', () => {
    const result = parseScheduleWords([
      ...cells, ...name(35), day('8,5', 1, 35), day('О', 8, 36), day('-', 9, 35),
      day('15', 11, 35, 40), day('38', 13, 35), day('Б', 29, 34),
      word('999', 900, 35),
    ], month)
    expect(result).toEqual({ candidates: [{ key: 'иванов иван', name: 'Иванов Иван', shifts: [
      { day: 0, value: 8.5 }, { day: 7, value: 'О' }, { day: 28, value: 'Б' },
    ] }], skipped: 2 })
  })
  it('recovers digit groups only when the full numbered header and geometry agree', () => {
    const group = { text: '12345', left: 195, width: 106, top: 5, height: 10, confidence: 90 }
    const result = parseScheduleWords([group, ...cells.slice(5), ...name(35), day('9', 2, 35)], month)
    expect(result.candidates[0].shifts).toEqual([{ day: 1, value: 9 }])
    expect(() => parseScheduleWords([{ ...group, width: 18 }, ...cells.slice(5), ...name(35), day('9', 2, 35)], month)).toThrow(/полную строку/)
  })
  it('fails safely for cropped date headers, conflicting months, and repeated header rows', () => {
    expect(() => parseScheduleWords([...cells.slice(1), ...name(35), day('9', 7, 35)], month)).toThrow(/полную строку/)
    expect(() => parseScheduleWords([...cells, ...name(35), day('9', 7, 35)], '2023-02')).toThrow(/полную строку/)
    expect(() => parseScheduleWords([...cells, ...cells.map(x => ({ ...x, top: x.top + 400 }))], month)).toThrow(/полную строку/)
  })
  it('rejects duplicate names and disregards the totals section', () => {
    expect(() => parseScheduleWords([...cells, ...name(35), ...name(58), day('9', 1, 35), day('10', 1, 58)], month)).toThrow(/одинаковые имена/)
    const result = parseScheduleWords([...cells, ...name(35), day('9', 1, 35), word('Итого:', 42, 58), ...name(80, 'Петров'), day('10', 1, 80)], month)
    expect(result.candidates).toHaveLength(1)
  })
  it('fills only recognized columns and preserves existing zero and unsaved content by default', () => {
    const currentRows = [{ key: 'иванов иван', name: 'Иванов Иван', days: [0, 'О', 'черновик', 8, ...Array(25).fill('')] }]
    const image = [{ name: '  Иванов  Иван ', shifts: [{ day: 0, value: 8 }, { day: 2, value: 10 }, { day: 4, value: 'Б' }] }]
    const draft = planScheduleImport(currentRows, image, month)
    expect(draft.rows[0].days.slice(0, 5)).toEqual([0, 'О', 'черновик', 8, 'Б'])
    expect(draft.conflicts).toBe(2)
    expect(draft.applied).toBe(1)
    expect(currentRows[0].days[4]).toBe('')
    expect(planScheduleImport(currentRows, image, month, true).rows[0].days.slice(0, 5)).toEqual([8, 'О', 10, 8, 'Б'])
  })
  it('extracts only good OCR bounds and accepts supported word data', () => {
    expect(wordsFromTsv('level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n4\t1\t1\t1\t1\t0\t50\t66\t20\t16\t-1\t\n5\t1\t1\t1\t1\t1\t50\t66\t20\t16\t91.4\t8,5\n5\t1\t1\t1\t1\t1\t50\t66\t0\t16\t91.4\tшифт')).toEqual([
      { text: '8,5', left: 50, top: 66, width: 20, height: 16, confidence: 91.4 },
    ])
  })
})
