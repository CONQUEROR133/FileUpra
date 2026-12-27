/** @param {unknown} value @returns {value is number} */
const finite = value => Number.isFinite(value)
/** @typedef {Record<string, {plan?: number|null, fact?: number|null}|undefined>} Totals */
/** @typedef {{date: string, store?: string, totals?: Totals|null, projectedRate?: number|null}} Reading */
export const salesKeys = { turnover:'Оборот', accessories:'Аксессуары', services:'Сервисы' }
export const fields = [...Object.keys(salesKeys),'base','serviceWork','insurance']
/** @param {number} a @param {number} b */
const sameAmount = (a,b) => Math.abs(a-b) < .005

// A single sale may appear under several sellers. Merge its allocated parts
// before counting baskets, and never send receipt identifiers to the browser.
/** @typedef {{receipts?: {label: string, facts: Record<string, number|null|undefined>}[]}} Seller */
/** @param {Seller[]} employees */
export function collectReceipts(employees) {
  /** @type {Map<string, Record<string, number> & {mixed: boolean}>} */
  const receipts = new Map()
  const sums = Object.fromEntries(fields.map(k=>[k,0]))
  let lines=0
  for (const person of employees) {
    for (const {label,facts} of person.receipts ?? []) {
      if (!label?.trim() || !facts) return null
      // 1C may include a document with no monetary allocation at all.
      if (fields.every(k=>facts[k]==null)) continue
      if (!finite(facts.turnover)) return null
      const id=label.trim().replace(/\s+/gu,' ').toLowerCase()
      const sale=receipts.get(id) ?? Object.assign(Object.fromEntries(fields.map(k=>[k,0])), {mixed:false})
      for (const k of fields) {
        const amount=facts[k] ?? 0
        if (!finite(amount)) return null
        sums[k]+=amount
        sale[k]=(sale[k] ?? 0)+amount
        if (amount<0) sale.mixed=true
      }
      receipts.set(id,sale)
      lines++
    }
  }
  return { receipts, sums, lines }
}

/** @param {{employees: Seller[], totals?: Totals|null}} report */
export function receiptQuality(report) {
  const count=report.employees.reduce((n,p)=>n+(p.receipts?.length??0),0)
  const incomplete = {state:'incomplete',lines:count}
  const collected=collectReceipts(report.employees)
  if (!collected) return incomplete
  const { receipts, sums, lines }=collected
  if (!lines) return count ? {...incomplete,reason:'empty'} : {state:'missing'}
  // A blank in a 1C receipt is safe to count as zero only after reconciliation.
  const totals=report.totals
  const reported=totals?.turnover?.fact
  if (!totals || !finite(reported)) return {...incomplete,reason:'total'}
  const mismatches=fields.filter(k=>!sameAmount(sums[k],totals[k]?.fact ?? 0))
  if (mismatches.length) return {
    ...incomplete, mismatches, turnover:sums.turnover, reported,
  }
  let sales=0, revenue=0, excluded=0, core=0, accessories=0, services=0, insurance=0, both=0, bare=0
  for (const row of receipts.values()) {
    if (row.mixed || row.turnover<=0) { excluded++; continue }
    if (!sameAmount(row.turnover,row.base+row.accessories+row.services) ||
        !sameAmount(row.services,row.serviceWork+row.insurance)) return incomplete
    sales++
    revenue+=row.turnover
    if (row.base<=0) continue
    core++
    if (row.accessories>0) accessories++
    if (row.services>0) services++
    if (row.insurance>0) insurance++
    if (row.accessories>0 && row.services>0) both++
    if (!row.accessories && !row.services) bare++
  }
  return {state:'ready',sales,average:sales?revenue/sales:null,core,accessories,services,
    insurance,both,bare,excluded,merged:lines-receipts.size,lines:count,empty:count-lines}
}

/** @param {unknown} a @param {unknown} b */
const delta=(a,b)=> finite(a) && finite(b) ? a-b : null
/** @param {Totals} totals @param {string} key */
function share(totals,key) {
  const turnover=totals.turnover?.fact
  const fact=totals[key]?.fact
  return finite(turnover) && turnover>0 && finite(fact) ? 100*fact/turnover : null
}

/** @param {Reading} current @param {Reading|null|undefined} previous */
export function salesChanges(current,previous) {
  if (!previous || !current.totals || !previous.totals || !current.store ||
      previous.store!==current.store || current.date.slice(0,7)!==previous.date.slice(0,7)) return null
  const currentTotals=current.totals, previousTotals=previous.totals
  return Object.entries(salesKeys).map(([key,label])=>({
    key,label,amount:delta(currentTotals[key]?.fact,previousTotals[key]?.fact),
    points:key==='turnover'?delta(current.projectedRate,previous.projectedRate)
      :delta(share(currentTotals,key),share(previousTotals,key)),
  }))
}

// Compare sales per unit of elapsed monthly weight with the pace required
// per remaining unit. December weights and the cutoff come from progressSummary.
/** @param {Totals|null|undefined} totals @param {unknown} share */
export function monthlyPace(totals,share) {
  return Object.entries(salesKeys).map(([key,label])=>{
    const {plan,fact}=totals?.[key] ?? {}
    if (!finite(plan) || plan<=0 || !finite(fact) || !finite(share) || share<=0 || share>1+1e-8)
      return {key,label,state:'missing'}
    const elapsed=Math.min(share,1)
    const gap=fact-plan*elapsed
    const left=Math.max(0,plan-fact)
    const behind=gap<-.005
    const uplift=behind && fact>0 && elapsed<1
      ? 100*(left*elapsed/((1-elapsed)*fact)-1) : null
    return {key,label,gap,left,uplift,closed:elapsed===1,
      state:behind?'behind':left===0?'met':'on-track'}
  })
}
