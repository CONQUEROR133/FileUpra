// Visual preferences are optional. Losing storage must not stop the interface.
/** @typedef {'night' | 'compact' | 'game-motion'} Preference */

/** @param {Preference} key */
export function readPreference(key) {
  try {
    return localStorage.getItem('upra-' + key)
  } catch {
    return null
  }
}

/** @param {Preference} key @param {string} value */
export function savePreference(key, value) {
  try {
    localStorage.setItem('upra-' + key, value)
    return ''
  } catch {
    return 'Браузер не сохранил настройку. Она действует только в этой вкладке до перезагрузки.'
  }
}
