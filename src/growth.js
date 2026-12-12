export const indicators = [
  ['accessories', 'Аксессуары'],
  ['services', 'Сервисы'],
  ['base', 'Основной товар'],
  ['serviceWork', 'Услуги'],
  ['insurance', 'Страховки'],
]

// Each snapshot contains month-to-date amounts. Never sum days or old revisions.
export function currentReports(list) {
  const versions = new Map()
  for (const row of list) {
    if (!versions.has(row.date) || versions.get(row.date).revision < row.revision) {
      versions.set(row.date, row)
    }
  }
  return [...versions.values()].sort((a,b) => b.date.localeCompare(a.date))
}

function share(amount, total) {
  if (!Number.isFinite(amount) || !Number.isFinite(total) || total <= 0) return null
  const result = amount / total * 100
  return Number.isFinite(result) ? result : null
}

export function evaluateShares(metrics, filter = 'all') {
  const groups = { below: [], met: [], missing: [] }
  for (const [key,label] of indicators) {
    if (filter !== 'all' && filter !== key) continue
    const plan = share(metrics?.[key]?.plan, metrics?.turnover?.plan)
    const fact = share(metrics?.[key]?.fact, metrics?.turnover?.fact)
    const delta = plan === null || fact === null ? null : fact - plan
    const group = delta === null ? 'missing' : delta < 0 ? 'below' : 'met'
    groups[group].push({ key, label, plan, fact, delta })
  }
  groups.below.sort((a,b) => a.delta - b.delta)
  return groups
}

export function growthReport(row, previous, filter = 'all') {
  const store = evaluateShares(row.totals, filter)
  const people = row.people.map(p => ({ name:p.name, ...evaluateShares(p.metrics, filter) }))
  const all = [store, ...people]
  const attention = people.filter(p => p.below.length)
  const missing = all.filter(p => p.missing.length)
  const met = all.filter(p => p.met.length)
  const comparable = previous && row.store === previous.store && previous.date < row.date &&
    row.date.slice(0,7) === previous.date.slice(0,7)
  const trend = comparable ? compare(store, evaluateShares(previous.totals,filter)) : null
  return { store, people, attention, missing, met, trend,
    allMet: !store.below.length && !attention.length && !missing.length }
}

function compare(now, before) {
  const valid = group => [...group.below, ...group.met]
  const previous = new Map(valid(before).map(m => [m.key, m]))
  const same = valid(now).filter(m => previous.has(m.key))
  if (!same.length) return null
  return {
    count: same.length,
    before: same.filter(m => previous.get(m.key).delta < 0).length,
    now: same.filter(m => m.delta < 0).length,
    changes: Object.fromEntries(same.map(m => [m.key, m.delta - previous.get(m.key).delta])),
  }
}
