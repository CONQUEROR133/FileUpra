import { daysInMonth, validDate } from './model.js'

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** @param {unknown} list @returns {list is Record<string, unknown>[]} */
const namedRows = list =>
  Array.isArray(list) && list.every(row => record(row) && typeof row.name === 'string' && row.name.trim())

/** @param {unknown} quality */
function validQuality(quality) {
  if (quality == null) return true
  if (!record(quality)) return false
  const { mismatches, turnover, reported, sales, average, rounded, daySales } = quality
  if (daySales != null && !Number.isFinite(daySales)) return false
  if ((rounded || daySales != null) && !(Number.isFinite(turnover) && Number.isFinite(reported))) return false
  if (mismatches != null) {
    if (!Array.isArray(mismatches)) return false
    if (mismatches.includes('turnover') && !(Number.isFinite(turnover) && Number.isFinite(reported))) return false
  }
  return quality.state !== 'ready' || !sales || Number.isFinite(average)
}

// Check the structures shared by the table, filters and dialogs before replacing their last good snapshot.
/** @param {unknown} data */
export function validGoalsResponse(data) {
  if (!record(data) || !validDate(data.date) || !namedRows(data.employees)) return false
  const { reportDate, store, daily, balances, pulse, summary, totals, trend } = data
  if (reportDate === null) {
    return (
      store === null &&
      totals === null &&
      summary === null &&
      data.employees.length === 0 &&
      daily == null &&
      balances == null
    )
  }
  if (typeof reportDate !== 'string' || !validDate(reportDate)) return false
  if (store !== null && !(record(store) && record(store.values))) return false
  if (daily != null && !(record(daily) && record(daily.values) && namedRows(daily.team))) return false
  if (balances != null) {
    if (!record(balances) || !namedRows(balances.employees) || !balances.employees.every(row => record(row.values))) {
      return false
    }
  }
  if (record(pulse) && pulse.state === 'ready') {
    if (!record(pulse.store) || !record(pulse.store.actual) || !namedRows(pulse.team)) return false
    if (!pulse.team.every(row => record(row.actual))) return false
  }
  // An import without the store total can still contain employees and earlier opening targets.
  if (summary === null) return totals === null
  if (!record(totals) || !record(totals.turnover) || !record(summary) || !namedRows(summary.people)) return false
  if (!summary.people.every(row => record(row.metrics) && record(row.metrics.turnover))) return false
  if (!validQuality(data.quality) || !validQuality(data.previousQuality)) return false
  if (trend !== undefined && !(Array.isArray(trend) && trend.every(item => record(item) && validDate(item.date)))) {
    return false
  }
  const { length, weights, workbook } = summary
  if (length !== daysInMonth(reportDate.slice(0, 7))) return false
  if (workbook != null && !(record(workbook) && record(workbook.projections))) return false
  return (
    weights == null ||
    (Array.isArray(weights) &&
      weights.length === length &&
      weights.every(weight => Number.isFinite(weight) && weight >= 0) &&
      weights.some(weight => weight > 0))
  )
}
