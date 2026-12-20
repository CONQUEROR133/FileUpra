import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { readPayrollSettings } from '../server/database.js'
import { calculatePayroll } from '../src/payroll.js'
import { salesWindow } from '../src/model.js'

// Deterministic employees, including a zero paid bonus, different levels of
// plan completion, an empty roster and a lead with a store-wide forecast.
export function examplePayroll() {
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../server/payroll-schema.sql',import.meta.url),'utf8'))
  const rules=readPayrollSettings(db,'Архангельск')
  db.close()
  const date='2026-12-21'
  const reportDate='2026-12-19'
  const metrics=(t,a,s)=>({
    turnover:{plan:t[0],fact:t[1]},
    accessories:{plan:a[0],fact:a[1]},
    services:{plan:s[0],fact:s[1]},
  })
  const rates=([turnover,accessories,services])=>({turnover,accessories,services})
  const staff=(name,key,sales,forecast,grade,paid,bonus,forecastBonus,tariff=200)=>({
    key,name,metrics:sales,
    payroll:{ grade,forecast:rates(forecast),bonus,forecastBonus,hours:[paid,0,0],total:paid+bonus,hourly:tariff,worked:100 },
  })
  const first=staff('Кузнецова Анна','a',metrics([2000000,1200000],[220000,105000],[100000,0]),[100,100,0],130000,24000,0,0)
  const second=staff('Тестов Алексей','b',metrics([4348950,1897714],[478384.5,223400],[217447.5,43706.5]),
    [109.03,119.8,51.8],85000,25400,5320,48217.34)
  const top=staff('Дмитриев Сергей','c',metrics([3000000,1938030],[320000,202549],[150000,73997]),
    [175.79,175.6,125.7],95000,23502.47,25255,166948.55)
  const double=staff('Соколова Дарья','d',metrics([6012222,2819226],[600740,167778],[300611,76056]),
    [134.03,79.9,72.3],98000,31788,12482,76253.16)
  const absent=staff('Длинная-Фамилия Александра-Екатерина','e',second.metrics,[109,120,51],81000,24300,0,23043)
  const incomplete={key:'f',name:'Тестов Олег',metrics:second.metrics,payroll:{grade:45000,hours:[]}}
  const unavailable={key:'g',name:'Без планов',metrics:metrics([0,0],[0,0],[0,0]),payroll:{grade:0,hours:[]}}
  const boss={key:'boss',manager:true,name:'Управляющий',metrics:second.metrics,payroll:{grade:85000,hours:[50000,0,0],forecastBonus:6789.6}}
  const employees=[first,second,top,double,absent,incomplete,unavailable,boss]
  const schedule={rows:['a','b','c','d'].map((key,i)=>({
    key,days:Array.from({length:31},(_,index)=>{
      if (index<20) return index%2 ? 10 : 'О'
      if (key==='a') return index===22 || index===26 ? 'О' : index===30 ? 8 : 9
      return (index+i)%3===0 ? 'О' : index%2 ? 12 : '10М'
    }),
  }))}
  const report={employees,date:reportDate,totals:metrics([22104430,12418820],[2431487,1250218],[1105222,352236]),
    storeRates:rates([56.18,51.42,31.87]),storeForecast:rates([86.59,79.6,52])}
  const payroll=calculatePayroll(report,schedule,date,rules)
  for(const row of payroll.rows){
    const days=schedule.rows.find(r=>'seller:'+r.key===row.key)?.days
    Object.assign(row.scenario,salesWindow(date,days,row.key==='manager',new Date('2026-12-21T07:00:00Z')))
  }
  payroll.rows.at(-1).scenario.overview={turnover:30608943,accessories:2926073,services:709498}
  return {date,reportDate,updatedAt:'2026-12-19T15:59:12Z',storeName:'Тестовый магазин',scheduleRevision:1,
    settings:{region:rules.region,staffCount:5,bands:rules.manager.bands,sellerBands:rules.seller.bands},...payroll}
}
