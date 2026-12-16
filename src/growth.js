import { earningsModel, estimate, money } from './earnings.js'

// Compare the same final turnover with two sales mixes. Count category sales once.
export function bonusRisk(row,bands) {
  const model=earningsModel(row,{sellerBands:bands})
  if(model.error || !model.fact.turnover)return null
  const {plan,fact}=model
  const categories=['accessories','services']
  if(fact.accessories+fact.services>fact.turnover)return null
  const risks={}
  for(const key of ['all',...categories]){
    const selected=categories.filter(k=>key==='all'||k===key)
    const needed=selected.reduce((sum,k)=>sum+Math.max(0,plan[k]-fact[k]),0)
    const turnover=money(Math.max(plan.turnover,fact.turnover+needed))
    const mix={turnover}
    for(const k of categories)mix[k]=money(fact[k]*turnover/fact.turnover)
    const recovered={...mix}
    for(const k of selected)recovered[k]=Math.max(plan[k],mix[k])
    const low=estimate(model,0,mix),high=estimate(model,0,recovered)
    if(low.error||high.error)continue
    risks[key]={turnover,low:low.bonus,high:high.bonus,loss:money(high.bonus-low.bonus)}
  }
  return risks
}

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
  const people = row.people.map(p => ({ name:p.name, risk:p.risks?.[filter], ...evaluateShares(p.metrics, filter) }))
  const attention = people.filter(p => p.below.length)
  const checked = people.filter(p => p.below.length || p.met.length)
  const allMet = [store, ...people].every(g => g.met.length && !g.below.length && !g.missing.length)
  return { store, people, attention, checked, allMet }
}
