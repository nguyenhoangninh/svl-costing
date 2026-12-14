// v1.18.2: reproduce F06–F16 using synthetic activity only.
import assert from 'node:assert/strict';
import { buildDataset } from '../src/engine/step1.js';
import { runStep2, buildReworkRegister, recheckRegisterRow } from '../src/engine/step2.js';
import { validateOpening, runStep3 } from '../src/engine/step3.js';
import { deriveInput, runBuild, engineDynamic, applyControl, wipFinal, postedByLot, writeInput } from '../src/engine/step3b.js';
import { importSales, validateSaveSales, runStep4, finalLayer } from '../src/engine/step4.js';
import * as F5 from '../src/engine/step5.js';

import { P, ser, synthErp } from './support/synth-data.mjs';

const { reports, MAT, price } = synthErp();
const ds = {};
for (const r of reports) { const d = buildDataset([r.header, ...r.rows], `${r.name}-202608.xlsx`, P); ds[d.key] = d; }

// ---------- STEP 2 / 2B
const s2 = runStep2(ds, P);
const register = buildReworkRegister(ds, P, [], []);
for (const r of register.rows) { r.rwType = 'NORMAL'; r.rwStatus = 'OPEN'; recheckRegisterRow(r); }
// ---------- STEP 3A: opening WIP (one material ends negative → 3B)
const opening = { period: P, source: 'synthetic', rows: [...MAT.T, ...MAT.O].map((m, i) => ({ code: m, name: `Material ${m}`, unit: 'PCS', qty: i === 3 ? 0 : 40, amt: i === 3 ? 0 : 40 * price[m] })) };
validateOpening(opening, ds, P);
const s3 = runStep3(ds, opening, s2, P, '');
// ---------- STEP 3B (amount basis, approve all)
const input = writeInput([], s3, false);
const b = runBuild({ erpMap: { rows: [] }, input, control: null, reg632: [], basis: 'AMOUNT' }, { step3: s3, step2: s2, datasets: ds, period: P });
for (const r of b.control.rows) r.decision = r.status === 'PASS' ? 'APPROVE' : 'HOLD';
applyControl(b.control, s3, '');
const inD = deriveInput(input, b.erpMap, s3, P);
const eng = engineDynamic(b.engine, inD, b.control);
const wf = wipFinal(s3, b.control, b.erpMap);
const HS = ['Invoice Date', 'Month', 'Customer', 'Product Number', 'Product Name', 'Exchange Rate', 'Quantity', 'Unit Price (USD)', 'Amount (USD)', 'Amount (VND)', 'Remark', 'SI Invoice No.', 'Invoice Line No.', 'Transaction Type', 'Bill Date', 'Original Invoice No.'];
const FX = 26000;
const sale = (day, cust, prod, qty, usd, inv, bill = null, orig = null) => [ser(day), 8, cust, prod, 'x', FX, qty, usd, qty * usd, qty * usd * FX, null, inv, null, qty < 0 ? 'SALES RETURN' : 'NORMAL SALE', bill, orig];
import * as W from '../src/engine/step3.js'
import * as B from '../src/engine/step3b.js'

const opening9 = W.openingFromClosing(s3,'2026-09',b);
assert.equal(Math.round(opening9.erpClosing*100), -2078617166);
assert.equal(Math.round(opening9.accounting*100), 209803834);
assert.equal(opening9.bridge.length,2);
assert.ok(W.validateOpening(opening9,{},'2026-09'));
assert.throws(()=>W.openingFromClosing(s3,'2026-10',b));
const still = {period:'2026-09',summary:{closingAmt:opening9.accounting},
  rows:opening9.rows.map(r=>({...r,closingQty:r.qty,closingAmt:r.amt}))};
assert.equal(W.openingFromClosing(still,'2026-10').accounting,opening9.accounting);
const src = rows=> {
  const data = {WIP_OPENING:[[],[],[],[],['Material Code','Material Name','Unit','Opening Qty','Opening Amount'],...rows]};
  return W.openingFromSource(data,W.detectOpeningSource(data),'test.xlsx',P).opening;
};
assert.throws(()=>src([['A','A','kg',2,100000],['','','',0,500000]]),/Material Code/);
for(const bad of ['abc','1,234','1.234',true,'1,2,3']) assert.throws(()=>src([['A','A','kg',2,bad]]),/Amount/);
assert.equal(src([['A','A','kg','150,00','1.500,00']]).rows[0].amt,1500);
const carry = {'03_WIP_CARRY':[[],['Period',P,'Accounting',100,'Rows',1],['Item Code','Item Name','Unit','Closing Qty','Closing Amount'],['A','A','kg',1,100]]};
const read = ()=>W.openingFromSource(carry,W.detectOpeningSource(carry),'carry.xlsx','2026-09');
assert.equal(read().opening.accounting,100);
carry['03_WIP_CARRY'][3][4]=90;
assert.throws(read,/03_WIP_CARRY/);
const S={period:P,pc:[{erp:'O',pcNo:'PC-A',prod:'A',rmIncl:1000},{erp:'O',pcNo:'PC-B',prod:'B',rmIncl:-200}]}
for(let mat of ['M','m','unrelated']){
let I=[{code:'M',key:'M',erp:'O',check:'PASS',basisQty:-10,basisAmt:-800,option:'ERP_AMOUNT',period:P}]
let ds2={'PC-M-O':{header:['PC No.','Product Code','Product Name','Material Code','Quantity','Total Cost'],rows:[['PC-A','A','A',mat,10,800]]}}
let E=B.rebuildEngine(I,S,ds2,P,'AMOUNT'),D=B.buildDetail(B.engineDynamic(E,I,null),I),C=B.buildControl(D,I,null)
B.setDecision(C.rows[0],'APPROVE');let a=B.applyControl(C,{rows:[{code:'M',closingQty:-10,closingAmt:-800}]},'')

if(mat==='unrelated'){
  assert.deepEqual(D.map(x=>x.share),[1.25,-0.25]);
  assert.equal(a.mode,'STOPPED');
} else {
  assert.equal(a.mode,'APPLIED');
  assert.equal(D[0].method,'ACTUAL_USAGE');
  assert.equal(D[0].allocAmt,-800);
}
}
let OP={period:P,status:'LOADED',rows:[100,200,300].map((tot,i)=>({period:P,srcPeriod:'2026-07',lid:'OP'+i,pc:'PC'+i,date:ser(1)-1,prod:'A',unit:'PCS',qty:1,rm:tot,tot}))};F5.validateOpeningFG(OP,P)
for(let ret of [false,true]){
let rows=[sale(2,'C','A',1,1,'X'),...(ret?[sale(3,'C','A',-1,1,'CN',null,'X')]:[]),sale(4,'C','A',1,1,'Y')]
let res=F5.runFIFO({period:P,opening:OP,caRows:[],salesRows:validateSaveSales(importSales({S:[HS,...rows]},'test.xlsx','MONTHLY',P),{rows:[]},P).db.rows,pmRows:[],fx:FX,overrides:{},dupDecisions:{},mode:'STRICT_DATE',step4:{current:'CURRENT',overall:'PASS',finalCost:0,qty:0}})

assert.equal(res.sales.find(x=>x.inv==='Y').tot,200);
assert.equal(res.runResult,'PASS');
}
const basic=(pc,amt,gl622=0)=>runStep4({period:P,step2:{status:'PASS',total:{alloc:0},pc},step3:{checks:{soVsStep2:{status:'PASS'},pcmVsPcp:{status:'PASS'},exceptions:{value:0}},summary:{outAmt:amt,mrAmt:0}},pm:{rows:[{product:'A',finalPrice:20},{product:'B',finalPrice:20}]},gl:{fx:26000,gl622,gl627:0},dupKeys:new Set(['O|PC-A|A'])})
const lot=(day,qty,cost,prod='A')=>({erp:'O',pcNo:'PC-'+prod,date:ser(day),qty,cost,alloc:0,prod})
const run5=(f,n)=>F5.runFIFO({period:P,opening:{period:P,status:'VALIDATED',rows:[]},caRows:f.rows,salesRows:validateSaveSales(importSales({S:[HS,sale(8,'C','A',n,20,'XX')]},'test.xlsx','MONTHLY',P),{rows:[]},P).db.rows,pmRows:[],fx:FX,overrides:{},dupDecisions:{},mode:'STRICT_DATE',step4:{current:'CURRENT',overall:f.overall,finalCost:f.totals.totalCost,qty:f.rows.reduce((a,r)=>a+r.qty,0)}})
let f=finalLayer(basic([lot(2,10,100000),lot(20,90,2700000)],2800000),null,null)

const r=run5(f,50);
assert.deepEqual([r.runResult,r.sales[0].fq,r.sales[0].tot],['BLOCKED',10,100000]);
assert.equal(run5(f,10).runResult,'PASS');
let z=finalLayer(basic([lot(2,10,100000),lot(3,10,400000,'B')],500000),new Map([['O|PC-C|C',{amt:-200000,qty:-1}],['O|PC-D|D',{amt:200000,qty:1}]]),null)

assert.equal(z.gate6,'CHECK');
let count=0,fail=0
for(let i=1;i<=200;i++){
let q=1+i%9,w=1+i%13,c=1000+i,d=3000+i,op=structuredClone(OP);op.rows=op.rows.slice(0,2)
for(let [j,x] of op.rows.entries()){x.qty=j?w:q;x.rm=x.tot=x.qty*(j?d:c);x.date-=1-j}
F5.validateOpeningFG(op,P)
let n=1+(i*7)%(q+w)
for(let mode of ['MONTHLY','STRICT_DATE']){
let result=F5.runFIFO({period:P,opening:op,caRows:[],salesRows:[{invDate:ser(8),product:'A',qty:n,invNo:'X',tranType:'NORMAL SALE',amtUSD:100,amtVND:2600000}],pmRows:[],fx:FX,overrides:{},dupDecisions:{},mode,step4:{current:'CURRENT',overall:'PASS',finalCost:0,qty:0}})
let expected=Math.min(q,n)*c+Math.max(0,n-q)*d
count++;if(Math.abs(result.totals.cogsA-expected)>0.01||Math.abs(result.totals.closeA-(q*c+w*d-expected))>0.01) fail++}}

assert.deepEqual([count,fail],[400,0]);
let fake={rows:[{code:'M',method:'DIRECT_632',decision:'APPROVE',status:'PASS',basisQty:-1,basisAmt:-50000,period:P}],builtAt:'2026-01-01'}
B.applyControl(fake,{rows:[]},'')
for(let date of ['', '2027-08-01','2026-08-31']){
let reg=B.build632(fake,[],[{period:P,code:'M',qty:-1,amt:-50000,ref:'TEST',postedBy:'test',postDate:date}])

const recorded=date==='2026-08-31';
assert.equal(reg[0].record==='RECORDED',recorded);
assert.equal(!B.step3BGateReason(fake,{forClose:true,reg632:reg}),recorded);
if(recorded){
 const prev = {period:P,summary:{closingAmt:-50000},rows:[{code:'M',closingQty:0,closingAmt:-50000}]};
 const o=W.openingFromClosing(prev,'2026-09',{control:fake,reg632:reg});
 assert.equal(o.accounting,0);
 assert.ok(W.validateOpening(o,{},'2026-09'));
 assert.equal(B.record632({...reg[0],dr:'632'}),'PENDING RECORD INFO');
}}
let k=0
for(let i=1;i<=100;i++){
let a=lot(1,i,1000*i),b=lot(2,i+10,2000*i,'B')
let result=runStep4({period:P,step2:{status:'PASS',total:{alloc:0},pc:[a,b]},step3:{checks:{soVsStep2:{status:'PASS'},pcmVsPcp:{status:'PASS'},exceptions:{value:0}},summary:{outAmt:3000*i,mrAmt:0}},pm:{rows:[{product:'A',finalPrice:20},{product:'B',finalPrice:20}]},gl:{fx:26000,gl622:950000,gl627:150000},directAdj:[{active:'Y',erp:'O',account:622,amount:50000,pc:'PC-A',prod:'A',reason:'test'}]})
let weight=(520000*i-a.cost)/(520000*(2*i+10)-3000*i)
if(Math.abs(result.rows[0].t622-50000-900000*weight)>1||Math.abs(result.rows[0].t627-150000*weight)>1)k++}

assert.equal(k,0);
let step3={period:P,rows:[{code:'M',closingQty:0,closingAmt:-200000,status:'CHECK NEGATIVE'}],summary:{closingAmt:-200000}}
let W3=B.writeInput([],step3,false)

assert.equal(B.wipFinal(step3,null,null).negFinal,1);
assert.equal(B.negHoldRows(step3,null,null,null,P).length,1);
let dat={'PC-M-O':{header:['PC No.','Product Code','Product Name','Material Code','Quantity','Total Cost'],rows:[['PC-A','A','A','M',10,100000]]}}
let inp=B.deriveInput(W3,{rows:[{code:'M',erp:'O'}]},step3,P)
let basis=B.rebuildEngine(inp,{period:P,pc:[{...lot(2,10,100000),rmIncl:100000}]},dat,P,'AMOUNT')
let ctl=B.buildControl(B.buildDetail(B.engineDynamic(basis,inp,null),inp),inp,null)
B.setDecision(ctl.rows[0],'APPROVE')
let ap=B.applyControl(ctl,step3,'')
let neg=finalLayer(basic([lot(2,10,100000),lot(3,10,400000,'B')],500000),B.postedByLot(B.engineDynamic(basis,inp,ctl)),null)

assert.equal(neg.gate6,'CHECK');
assert.throws(()=>run5(neg,5));
assert.throws(()=>run5({...neg,overall:'PASS'},5),/Giá thành âm/);
let ret=F5.runFIFO({period:P,opening:OP,caRows:[],salesRows:[],pmRows:[],fx:FX,overrides:{},dupDecisions:{},mode:'STRICT_DATE',step4:{current:'CURRENT',overall:'PASS',finalCost:0,qty:0}})

assert.deepEqual(ret.closing.map(x=>x.tot),[100,200,300]);
let next=F5.openingFromClosing(ret,'2026-09','');F5.validateOpeningFG(next,'2026-09')
let sold=F5.runFIFO({period:'2026-09',opening:next,caRows:[],salesRows:[{invDate:ser(1)+32,product:'A',qty:1,invNo:'Z',tranType:'NORMAL SALE',amtUSD:100,amtVND:2600000}],pmRows:[],fx:FX,overrides:{},dupDecisions:{},mode:'STRICT_DATE',step4:{current:'CURRENT',overall:'PASS',finalCost:0,qty:0}})

assert.equal(sold.totals.cogsA,100);

// Reapplying must be idempotent. HOLD must take out every posting.
const replay = structuredClone(b);
const repost = () => W.openingFromClosing(s3,'2026-09',replay);
for (let i=0;i<3;i++) {
  assert.equal(B.applyControl(replay.control,s3,'').mode,'APPLIED');
  const again = repost(); W.validateOpening(again,{},'2026-09'); assert.deepEqual(again.rows,opening9.rows);
}
for(const row of replay.control.rows) B.setDecision(row,'HOLD','Testing rollback');
assert.equal(B.applyControl(replay.control,s3,'Testing rollback').mode,'NO_ADJ');
assert.equal(repost().accounting,wf.erpClosing);
assert.equal(B.postedByLot(B.engineDynamic(replay.engine,inD,replay.control)).size,0);
assert.throws(()=>W.openingFromClosing({...s3,rows:s3.rows.slice(1).concat(s3.rows[1])},'2026-09',b));
const parts=F5.productionLayers([{ ...f.rows[0], totalRM:2801000,t622:2000,t627:500 }]);
assert.deepEqual(parts.map(x=>x.totalCost),[100350,2703150]);
assert.equal(parts.reduce((sum,p)=>sum+p.totalCost,0),2803500);
console.log('F06–F16 passed including 400 FIFO and 100 overhead cases');
