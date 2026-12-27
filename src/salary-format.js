import { signed } from './forecast-format.js'
import { salesKeys } from './sales-analysis.js'

export const labels = salesKeys
export const objectNames = {turnover:'оборот',accessories:'аксессуары',services:'сервисы'}
export const byMetric = {turnover:'по обороту',accessories:'по аксессуарам',services:'по сервисам'}
const decimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const currency = new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2,trailingZeroDisplay:'stripIfInteger'})
const plural = new Intl.PluralRules('ru-RU')
export const number = n => Number.isFinite(n) ? decimal.format(n) : ''
export const exact = n => Number.isFinite(n) ? currency.format(n)+'\u00a0₽' : '—'
export function rate(n) {
  if (!Number.isFinite(n)) return '—'
  const percent=Number((n*100).toPrecision(15))
  // Never label a value just below a whole turnover step as already reached.
  const next=Math.floor(percent)+1
  return percent>=next-.005 ? '<'+number(next)+'%' : number(percent)+'%'
}
export const delta = n => signed(n)+exact(Math.abs(n))
export const change = n => signed(n)+number(Math.abs(n))+'%'
export const tone = n => n>0 ? 'eg-up' : n<0 ? 'eg-down' : ''
export const perDay = m => m.store ? 'за день' : 'за смену'
export const periods = model => {
  const {count,store} = model
  const forms = store ? {one:'день',few:'дня',many:'дней'} : {one:'смена',few:'смены',many:'смен'}
  return count==null ? 'Нет графика' : count+'\u00a0'+forms[plural.select(count)]
}
export function read(input) {
  const raw = input?.replace(/\s/g,'').replace(',','.')
  return /^\d{1,12}(?:\.\d{0,2})?$/.test(raw) ? Number(raw) : null
}
