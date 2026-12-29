import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, vi } from 'vitest'
import { readPayrollSettings } from '../server/database.js'
import { parseReport, reconcileReport } from '../src/model.js'
import { calculatePayroll } from '../src/payroll.js'
import { bonusParts, bonusAdditions, sellerAllocations, wages, goalAt, reportedBonusGap } from '../src/payroll-math.js'
import { estimate, targetSales } from '../src/earnings.js'
import { analysePotential, plannerModel, changeTarget } from '../src/salary-scenarios.js'

const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../server/payroll-schema.sql',import.meta.url),'utf8'))
const config = readPayrollSettings(db,'Архангельск')
db.close()
const rates = {turnover:1,accessories:.9,services:.95}
const plan = {turnover:100000,accessories:10000,services:5000}
const fact = {turnover:100000,accessories:9000,services:4750}
const regional = {grade:10000,bands:config.seller.bands,regional:true,plan,fact}
const settings = {sellerBands:config.seller.bands,bands:config.manager.bands,region:config.region}
const now = '2026-11-30'

test('Полные пункты берутся из сумм даже при округлении 1С вверх. Предел 500% только у продавца',()=>{
  for (const [turnover,expected] of [
    [0,0],[79999.99,4977],[80000,5040],[80999.99,5040],[81000,5240],[90000,7040],
    [91000,7340],[99999.99,9740],[100000,10040],[101000,10140],[500000,50040],[570000,50040],
  ]) {
    const result = bonusParts(regional,rates,{...plan,turnover})
    assert.equal(result.bonus,expected)
  }
  const boss={...regional,bands:config.manager.bands}
  assert.equal(bonusParts(boss,rates,{...plan,turnover:570000}).bonus,57000)
  assert.equal(bonusParts({...regional,regional:false},rates,plan).bonus,10000)
})

test('Округление AI до копейки и AJ до сотых, без округления AH до сложения',()=>{
  const additions={shipping:10,other:20}
  const result=bonusParts({...regional,additions},rates,fact)
  assert.deepEqual(result,{factor:1.004,turnoverAward:10040,multiplier:.86,kpi:8634.4,bonus:8664.4})
  assert.equal(bonusParts({...regional,grade:.29},rates,fact).bonus,.2)
  assert.equal(bonusParts({...regional,grade:.17},rates,fact).bonus,.1)
  assert.equal(bonusParts(regional,rates,{...fact,accessories:9999,services:4525}).multiplier,.90)
  assert.equal(bonusParts(regional,rates,{...fact,accessories:11000,services:4525}).multiplier,.91)
  assert.equal(bonusParts(regional,rates,{...fact,accessories:-1000,services:5000}).multiplier,-.1)
})

test('Контроль действующих ставок и пределов при базе 10 000 ₽', () => {
  const calc = (model, turnover) => bonusParts(model, rates, { ...plan, turnover }).bonus
  assert.equal(calc(regional,80000),5040)
  assert.equal(calc({ ...regional, regional:false },80000),5000)
  assert.equal(calc(regional,501000),calc(regional,500000))
  const manager = { ...regional, bands:config.manager.bands }
  assert.equal(calc(manager,501000)-calc(manager,500000),100)
})

test('Контроль действующей модели для возвратов и печатного процента при нулевом плане', () => {
  assert.equal(bonusParts(regional, rates, { ...plan, accessories:-1000, services:5000 }).bonus, -1004)
  assert.equal(bonusParts(regional, rates, { ...plan, accessories:-1000, services:-500 }).bonus, 100.4)
  const zeroPlan = { ...regional, plan:{ ...plan, accessories:0 } }
  assert.equal(bonusParts(zeroPlan, { ...rates, accessories:1 }, plan).bonus, 10040)
  assert.equal(bonusParts(zeroPlan, { ...rates, accessories:null }, plan).bonus, null)
})

test('Доплаты сохраняются при нуле KPI, пропущенный оборот не выдаётся за ноль',()=>{
  const model={...regional,additions:{shipping:1.05,other:2}}
  assert.equal(bonusParts(model,{turnover:0}).bonus,3.1)
  assert.equal(bonusParts(model,{...rates,accessories:0}).bonus,3.1)
  assert.equal(bonusParts(model,{...rates,turnover:null}).bonus,null)
  assert.equal(bonusParts(model,{...rates,services:null}).bonus,null)
  assert.equal(bonusParts({...regional,additions:{other:-1.05}},{turnover:0}).bonus,-1.1)
})

test('Расшифровка AW–AY учитывается один раз. AV служит контролем или заменяет отсутствующие части',()=>{
  const read=awards=>bonusAdditions({awards})
  const parts={shipping:10,inShop:5,tradeIn:7,special:8,complete:true}
  assert.equal(read({...parts,subtotal:20}).total,30)
  assert.equal(read({...parts,subtotal:90}).mismatch,true)
  assert.equal(read({...parts,subtotal:90}).other,20)
  assert.equal(read(parts).other,20)
  assert.equal(read({subtotal:20,complete:true}).other,20)
  assert.equal(read({subtotal:0,shipping:10}).other,0)
  assert.equal(bonusAdditions({bonus:500}),null)
})

test('Расчёт часов по ставке. Праздничные часы не прибавляются повторно к переработке',()=>{
  const p={hourly:240.045,worked:175,time:{norm:159,holiday:9.5,overtime:16}}
  assert.deepEqual(wages(p,false,'2026-11'),[42007.88,1320.25,2280.43])
  assert.deepEqual(wages({...p,hours:[1,0,0]},false,'2026-11'),[1,0,0])
  for (const [worked,extra] of [[150,0],[159,0],[160,50],[161,100],[162,200]]) {
    assert.equal(wages({hourly:100,worked,time:{norm:159}},false,'2026-11')[1],extra)
  }
  assert.deepEqual(wages({hourly:50000,worked:140,time:{norm:128}},true,'2026-11'),[40251.6,0,0])
  assert.deepEqual(wages({hourly:59000,time:{norm:88}},true,'2026-10'),[29500,0,0])
  assert.deepEqual(wages({hourly:59000,time:{norm:88}},true,'2026-12'),[null,0,0])
  assert.equal(wages({hourly:50000,time:{norm:128}},true,'2027-01')[0],null)
})

test('Продавцы с планом определяют грейд. Для плана HALF_UP, для базы усечение',()=>{
  const people=[1,2,0].map(coefficient=>({payroll:{coefficient,plannedHours:100}}))
  const calc=amount=>sellerAllocations(people,{turnover:{plan:amount}},config,true)
  assert.deepEqual(calc(6500000),[
    {grade:43666.66,plans:{turnover:2166666.67}},
    {grade:87333.33,plans:{turnover:4333333.33}}, {},
  ])
  for(const amount of [1999999.99,8000000,8999999.99,12000000])assert.equal(calc(amount)[0].grade,null)
  assert.ok(calc(9000000)[0].grade>0)
})

const line=fields=>Array.from({length:49},(_,i)=>fields[i]??'').join('\t')
const header=line({0:'Магазин',1:'Продавец',25:'Страховки',46:'inShop',47:'Trade in',48:'Премия_РОП'})
const sub=line({5:'Персональный план',6:'Факт продаж',34:'Премия прогноз',35:'Сумма премии база',
  41:'Норма часов',42:'Факт часов переработка',43:'Факт часов праздничные',44:'Отгрузки',45:'Сумма премий'})
const sales={5:100000,6:100000,7:99,8:150,13:10000,14:9000,15:99,16:100,17:5000,18:4750,19:92,20:100}
const seller={0:'Архангельск',1:'Тест',2:'Старший продавец',3:180,4:1,...sales,
  34:7777,35:10000,39:'240,045',40:175,41:159,43:'9,5',44:10,45:20,46:5,47:7,48:8}
const boss={0:'Архангельск',1:'Руководитель',2:'Управляющий',35:10000,36:50000,48:1000,45:1000}
const total=line({0:'Итого',...sales})
const data=(person,withHeader=true)=>[...(withHeader?[header,sub]:[]),line(boss),line(person),total].join('\r\n')
const run=(person=seller,date=now,withHeader=true)=>{
  const report=reconcileReport({...JSON.parse(JSON.stringify(parseReport(data(person,withHeader)))),date})
  const schedule={rows:[{key:'тест',days:[...Array(20).fill(10),...Array(10).fill('')]}]}
  vi.useFakeTimers({now:new Date('2026-12-01T04:00:00Z')})
  try { return calculatePayroll(report,schedule,date,config).rows }
  finally { vi.useRealTimers() }
}

test('Ошибки в часах и доплатах не превращаются в нулевые начисления',()=>{
  assert.throws(()=>parseReport(data({...seller,43:176})),/Праздничные часы/)
  assert.throws(()=>parseReport(data({...seller,46:'ошибка'})),/Проверьте сумму/)
  assert.throws(()=>parseReport(data({...seller,40:-1})),/Проверьте сумму/)
  assert.equal(parseReport(data({...seller,44:'-25,5'})).employees[1].payroll.awards.shipping,-25.5)
})

const fullSeller = {
  ...seller, 29:54272.96, 30:8664.4, 31:8634.4, 32:10040, 33:.86,
  36:42007.88, 37:1320.25, 38:2280.43,
}

for (const withHeader of [true, false]) {
  const format = withHeader ? 'с заголовками' : 'без заголовков'
  test(`Полная 1С ${format} отклоняет ошибочную сумму с номером строки и столбца`, () => {
    for (const column of [29, 30, 34, 35, 36, 37, 38, 39, 44, 45, 46, 47, 48]) {
      assert.throws(
        () => parseReport(data({ ...fullSeller, [column]:'########' }, withHeader)),
        new RegExp(`Строка ${withHeader ? 4 : 2}, столбец ${column + 1}\\.`),
      )
    }
  })

  test(`Полная 1С ${format} сохраняет пустые суммы, нули и отрицательные значения`, () => {
    const payroll = parseReport(data({
      ...fullSeller, 29:'', 30:'0 ₽', 34:'−12,50', 35:'', 36:'1\u202f200,50 ₽', 37:'', 38:0,
    }, withHeader)).employees[1].payroll
    assert.equal(payroll.total, null)
    assert.equal(payroll.bonus, 0)
    assert.equal(payroll.forecastBonus, -12.5)
    assert.equal(payroll.grade, null)
    assert.deepEqual(payroll.hours, [1200.5, null, 0])
  })
}

test('В закрытом месяце прогноз не подменяет факт и прошлые смены не увеличивают выплату',()=>{
  const [employee,manager]=run()
  assert.equal(employee.actual.bonus,8664.4)
  assert.equal(employee.payment.actual,54272.96)
  assert.equal(employee.forecast.bonus,employee.actual.bonus)
  assert.equal(employee.forecastKpi,7777)
  assert.equal(employee.future,0)
  assert.equal(employee.monthPay,employee.payment.actual)
  assert.equal(manager.actual.bonus,9600)
  assert.equal(manager.payment.actual,59600)
  for(const row of [employee,manager]) {
    const model=plannerModel(row,settings)
    assert.equal(model.count,0)
    assert.equal(model.forecast,null)
    assert.equal(analysePotential(model,model.base).current.pay,row.payment.actual)
    assert.equal(estimate(model,model.base,model.fact).pay,row.payment.actual)
  }
})

test('Состав управляющих помечается без изменения строк и сумм расчёта', () => {
  const report = { ...parseReport(data(seller)), date:'2026-11-14' }
  const [manager, employee] = report.employees
  const otherManager = { ...manager, key:'другой управляющий', payroll:{ ...manager.payroll, bonus:7000 } }
  const calculate = employees => calculatePayroll({ ...report, employees }, null, report.date, config)
  assert.equal(calculate([manager, employee]).managerCount, 1)
  const missing = calculate([employee])
  assert.equal(missing.managerCount, 0)
  assert.equal(missing.rows.at(-1).key, 'manager')
  assert.equal(missing.rows.at(-1).sources[0], 'Расчёт')
  const multiple = calculate([otherManager, manager, employee])
  assert.equal(multiple.managerCount, 2)
  assert.deepEqual(multiple.rows, calculate([otherManager, employee]).rows)
  assert.equal(multiple.rows.at(-1).actual.bonus, 7000)
})

test('Октябрьская сверка показывает разницу AJ без подмены AG и AF из 1С', () => {
  const text = [header, sub, line({ ...boss, 29:56900, 30:6900, 33:.59 }), line(seller),
    line({ 0:'Итого', ...sales, 14:10000, 18:3700 })].join('\n')
  const date = '2026-10-31'
  const report = { ...parseReport(text), date }
  const manager = calculatePayroll(report, null, date, config).rows.at(-1)
  assert.equal(manager.computed.multiplier,.74)
  assert.equal(manager.computed.bonus,8400)
  assert.equal(manager.actual.bonus,6900)
  assert.equal(manager.payment.actual,56900)
  assert.equal(reportedBonusGap(manager),-1500)

  assert.equal(reportedBonusGap({ ...manager, actual:{ bonus:8400 } }),0)
  assert.equal(reportedBonusGap({ ...manager, actual:{ bonus:0 } }),-8400)
  assert.equal(reportedBonusGap({ ...manager, computed:{ bonus:null } }),null)
  assert.equal(reportedBonusGap({ ...manager, sources:['Расчёт'] }),null)
})

test('Отсечка 21:00 МСК сохраняет расчёт и отдельно отмечает раннюю выгрузку', () => {
  const report = { ...parseReport(data(seller)), date:now, updatedAt:'2026-11-30T06:00:00Z' }
  vi.useFakeTimers({ now:new Date('2026-11-30T17:59:59Z') })
  try {
    const calculate = (input = report) => calculatePayroll(input, null, now, config)
    const open = calculate()
    assert.equal(open.rows[0].scenario.closed, false)
    assert.equal(open.reportLoadedBeforeClose, false)

    vi.setSystemTime(new Date('2026-11-30T18:00:00Z'))
    const early = calculate()
    const afterCutoff = calculate({ ...report, updatedAt:'2026-11-30T18:00:00Z' })
    assert.equal(early.rows[0].scenario.closed, true)
    assert.equal(early.reportLoadedBeforeClose, true)
    assert.equal(afterCutoff.reportLoadedBeforeClose, false)
    assert.equal(calculate({ ...report, updatedAt:null }).reportLoadedBeforeClose, false)
    assert.deepEqual(early.rows, afterCutoff.rows)
    assert.equal(early.rows[0].payment.actual, open.rows[0].payment.actual)
  } finally { vi.useRealTimers() }
})

test('Импортированные нули сохраняются, но не используются для подгонки независимой модели',()=>{
  const [row]=run({...seller,29:0,30:0,31:0,32:0,33:0})
  assert.equal(row.actual.bonus,0)
  assert.equal(row.payment.actual,0)
  assert.equal(row.computed.bonus,8664.4)
  const model=plannerModel(row,settings)
  assert.equal(estimate(model,model.base,model.fact).pay,54272.96)
})

test('Формат без шапки распознаётся по ширине и заполненным полям, не только по длине',()=>{
  const [row]=run({...seller,29:54272.96,30:8664.4,31:8634.4,32:10040,33:.86,36:42007.88,37:1320.25,38:2280.43},now,false)
  assert.equal(row.computed.bonus,8664.4)
  assert.equal(row.scenario.additions.total,30)
  const old=parseReport(data({...seller,31:'',32:'',33:''},false)).employees[1].payroll
  assert.equal(old.awards,undefined)
})

test('Открытый месяц, прогноз и подбор цели учитывают фиксированные премии без повторения',()=>{
  const [row]=run(seller,'2026-11-14')
  const m=plannerModel(row,settings)
  assert.equal(row.future,25)
  const current=analysePotential(m,m.base).current
  assert.equal(current.pay,row.monthPay)
  assert.equal(current.bonus,row.forecast.bonus)
  const raised=changeTarget(m,current.sales,'turnover',170)
  const next=estimate(m,m.base,raised)
  assert.equal(next.breakdown.bonus-next.breakdown.kpi,30)
  assert.ok(targetSales(m,m.base,next.pay).pay>=next.pay)
  assert.equal(goalAt(1000.01,90),900.01)
})
