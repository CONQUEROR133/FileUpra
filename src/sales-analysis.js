const finite = Number.isFinite
export const salesKeys = { turnover:'Оборот', accessories:'Аксессуары', services:'Сервисы' }
const fields = [...Object.keys(salesKeys),'base','serviceWork','insurance']
const sameAmount = (a,b) => Math.abs(a-b) < .005

// A single sale may appear under several sellers. Merge its allocated parts
// before counting baskets, and never send receipt identifiers to the browser.
export function receiptQuality(report) {
  const receipts = new Map()
  const sums = Object.fromEntries(fields.map(k=>[k,0]))
  const incomplete = {state:'incomplete'}
  let lines=0
  for (const person of report.employees) {
    for (const {label,facts} of person.receipts ?? []) {
      if (!label?.trim() || !finite(facts?.turnover)) return incomplete
      const id=label.trim().replace(/\s+/gu,' ').toLowerCase()
      const sale=receipts.get(id) ?? {mixed:false}
      for (const k of fields) {
        const amount=facts[k] ?? 0
        if (!finite(amount)) return incomplete
        sums[k]+=amount
        sale[k]=(sale[k] ?? 0)+amount
        if (amount<0) sale.mixed=true
      }
      receipts.set(id,sale)
      lines++
    }
  }
  if (!lines) return {state:'missing'}
  // A blank in a 1C receipt is safe to count as zero only after reconciliation.
  if (!finite(report.totals?.turnover?.fact)) return incomplete
  const mismatches=fields.filter(k=>!sameAmount(sums[k],report.totals[k]?.fact ?? 0))
  if (mismatches.length) return {
    ...incomplete, mismatches, lines, turnover:sums.turnover, reported:report.totals.turnover.fact,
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
    insurance,both,bare,excluded,merged:lines-receipts.size}
}

const delta=(a,b)=> finite(a) && finite(b) ? a-b : null
const share=(totals,k)=> totals?.turnover?.fact>0 && finite(totals[k]?.fact)
  ? 100*totals[k].fact/totals.turnover.fact : null

export function salesChanges(current,previous) {
  if (!previous || !current.totals || !previous.totals || !current.store ||
      previous.store!==current.store || current.date.slice(0,7)!==previous.date.slice(0,7)) return null
  return Object.entries(salesKeys).map(([key,label])=>({
    key,label,amount:delta(current.totals[key]?.fact,previous.totals[key]?.fact),
    points:key==='turnover'?delta(current.projectedRate,previous.projectedRate)
      :delta(share(current.totals,key),share(previous.totals,key)),
  }))
}

// Compare sales per unit of elapsed monthly weight with the pace required
// per remaining unit. December weights and the cutoff come from progressSummary.
export function monthlyPace(totals,share) {
  return Object.entries(salesKeys).map(([key,label])=>{
    const {plan,fact}=totals?.[key] ?? {}
    if (!(plan>0) || !finite(fact) || !finite(share) || share<=0 || share>1+1e-8)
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
