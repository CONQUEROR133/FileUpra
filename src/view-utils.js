/** @param {unknown} value */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character)
}

const lineIcon = (path = '') => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`

export const refreshIcon = lineIcon('M20 5v5h-5M4 19v-5h5M20 10a8.25 8.25 0 0 0-15-2M4 14a8.25 8.25 0 0 0 15 2')
export const closeIcon = lineIcon('M6 6l12 12M6 18 18 6')

/** @param {string} title @param {string} id */
export function sheetHeading(title, id) {
  return `<form class="sheet-head" method="dialog">
    <h2 id="${escapeHtml(id)}">${escapeHtml(title)}</h2>
    <button class="icon-button" aria-label="Закрыть" title="Закрыть" autofocus>${closeIcon}</button>
  </form>`
}
