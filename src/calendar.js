/** @param {unknown} month @returns {month is string} */
export function validMonth(month) {
  return typeof month === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)
}

/** @param {string} month */
export function daysInMonth(month) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 0)).getUTCDate()
}

/** @param {unknown} date @returns {date is string} */
export function validDate(date) {
  return (
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    validMonth(date.slice(0, 7)) &&
    +date.slice(-2) >= 1 &&
    +date.slice(-2) <= daysInMonth(date.slice(0, 7))
  )
}
