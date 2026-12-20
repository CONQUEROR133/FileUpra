import { openDatabase } from '../server/database.js'
import { daysInMonth, employeeKey, parseReport } from '../src/model.js'

// Synthetic December, one report per day and a revised final report.
export function seedForecast(env) {
  const { db, close } = openDatabase(env)
  const month='2026-12'
  const sales=[213,164,258,123,379,620,296,151,108,380,417,675,330,221,460,340,269,382,716]
  const names=['Тестов Алексей','Петрова Мария','Смирнова Дарья','Соколов Илья']
  const rows=names.map((name,i)=>({
    name, key:employeeKey(name),
    days:Array.from({length:daysInMonth(month)},(_,j)=>(j+1-sales.length+i+40)%4===3?'О':10),
  }))
  const row=(i,amount,revised)=>{
    const total=i===-1
    const ratio=total?1:[.29,.26,.24,.21][i]
    const plan=total?12000000:[1900000,2800000,3300000,4000000][i]
    const cells=Array(48).fill('')
    Object.assign(cells, {0:total?'Итого':'Архангельск · Тест',1:total?'':names[i],2:total?'':'Продавец',
      3:total?'':rows[i].days.reduce((a,b)=>a+(Number(b)||0),0),4:total?'':1,
      5:plan,6:Math.round(amount*ratio),13:plan*.08,14:Math.round((amount*.065-(revised?6200:0))*ratio),
      17:plan*.055,18:Math.round(amount*.058*ratio)})
    return cells.join('\t')
  }
  const payload=(amount,revised=false)=>JSON.stringify(parseReport([
    ...names.map((_,i)=>row(i,amount,revised)),row(-1,amount,revised),
  ].join('\n')))
  try {
    db.prepare('INSERT INTO schedule VALUES(?,?,1)').run(month,JSON.stringify(rows))
    const insert=db.prepare('INSERT INTO report(date,payload,updated_at) VALUES(?,?,?)')
    let amount=0
    for(const [i,n] of sales.entries()){
      const date=month+'-'+String(i+1).padStart(2,'0')
      const last=i===sales.length-1
      const previous=amount
      amount+=n*1000
      const at=date+'T21:15:00+03:00'
      insert.run(date,payload(last?previous:amount),last?date+'T09:55:00+03:00':at)
      if(last)db.prepare('UPDATE report SET payload=?,updated_at=?,revision=2 WHERE date=?').run(payload(amount,true),at,date)
    }
  } finally { close() }
}
