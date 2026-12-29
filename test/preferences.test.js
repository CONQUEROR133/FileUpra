import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'
import { readPreference, savePreference } from '../src/preferences.js'

afterEach(() => vi.unstubAllGlobals())

test('настройки сохраняются под прежними именами ключей', () => {
  const store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  })
  for (const [key, value] of [
    ['night', 'true'],
    ['compact', 'false'],
    ['game-motion', 'off'],
  ]) {
    assert.equal(readPreference(key), null)
    assert.equal(savePreference(key, value), '')
    assert.equal(store.get('upra-' + key), value)
    assert.equal(readPreference(key), value)
  }
})

test('запрет чтения и полная квота не прерывают работу интерфейса', () => {
  const denied = () => {
    throw new Error('Storage disabled')
  }
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
  assert.equal(readPreference('night'), null)
  assert.match(savePreference('game-motion', 'off'), /только в этой вкладке/)
})
