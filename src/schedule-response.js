// Only replace a draft with a complete month. The server validates shift values.
/** @param {unknown} value @param {number} length */
export function validSchedule(value, length) {
  if (!value || typeof value !== 'object' || !('revision' in value) || !('rows' in value)) return false
  const { revision, rows } = value
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(rows)) {
    return false
  }
  return rows.every(
    row =>
      typeof row?.name === 'string' &&
      typeof row.key === 'string' &&
      Array.isArray(row.days) &&
      row.days.length === length,
  )
}
