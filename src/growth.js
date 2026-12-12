export const indicators = [
  ['accessories', 'Аксессуары'],
  ['services', 'Сервисы'],
  ['base', 'Основной товар'],
  ['serviceWork', 'Услуги'],
  ['insurance', 'Страховки'],
]

function share(amount, total) {
  if (!Number.isFinite(amount) || !Number.isFinite(total) || total <= 0) return null
  const result = amount / total * 100
  return Number.isFinite(result) ? result : null
}

// Use the original ruble amounts, never the rounded percentages on the card.
export function recovery(category, turnover) {
  const plan=share(category?.plan,turnover?.plan)
  const fact=share(category?.fact,turnover?.fact)
  if(plan===null || fact===null || fact>=plan)return null
  const remaining=turnover.plan-turnover.fact
  const needed=category.plan-category.fact
  if(remaining<=0 || needed>remaining) {
    // Best possible case: every additional ruble is sold in this category.
    const ratio=category.plan/turnover.plan
    const minimum=ratio<1 ? (ratio*turnover.fact-category.fact)/(1-ratio) : null
    return {extra:true,minimum:Number.isFinite(minimum)?minimum:null}
  }
  const ratio=needed/remaining
  return {needed,remaining,required:ratio*100,per100k:ratio*100000}
}

export function evaluateShares(metrics, filter = 'all') {
  const groups = { below: [], met: [], missing: [] }
  for (const [key,label] of indicators) {
    if (filter !== 'all' && filter !== key) continue
    const plan = share(metrics?.[key]?.plan, metrics?.turnover?.plan)
    const fact = share(metrics?.[key]?.fact, metrics?.turnover?.fact)
    const delta = plan === null || fact === null ? null : fact - plan
    const group = delta === null ? 'missing' : delta < 0 ? 'below' : 'met'
    groups[group].push({ key, label, plan, fact, delta,
      recovery:group==='below' ? recovery(metrics[key],metrics.turnover) : null })
  }
  groups.below.sort((a,b) => a.delta - b.delta)
  return groups
}

export function growthReport(row, filter = 'all') {
  const store = evaluateShares(row.totals, filter)
  const people = row.people.map(p => ({ name:p.name, ...evaluateShares(p.metrics, filter) }))
  const attention = people.filter(p => p.below.length)
  const checked = people.filter(p => p.below.length || p.met.length)
  const allMet = [store, ...people].every(g => g.met.length && !g.below.length && !g.missing.length)
  return { store, people, attention, checked, allMet }
}
