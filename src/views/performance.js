// Read-only analytics. Each month has a single source, with no inferred FIFO costs.
import {customerPL,productPL,custKey} from '../engine/custpl.js';
import {invoiceDetail} from '../engine/dashboard-intelligence.js';
import {getLang} from '../i18n.js';

const tr=(vi,en)=>getLang()==='en'?en:vi;
export function months(period,calendar=false){
  const [y,m]=period.split('-').map(Number);
  const start=calendar?y*12:(y-(m<4?1:0))*12+3;
  return Array.from({length:y*12+m-start},(_,i)=>Math.floor((start+i)/12)+'-'+String((start+i)%12+1).padStart(2,'0'));
}
const sum=(rows,key)=>rows.reduce((a,x)=>a+x[key],0);
export function aggregate(rows){
  const valid=rows.filter(x=>x?.gp!=null);
  if(!valid.length)return null;
  const net=sum(valid,'net'),gp=sum(valid,'gp');
  return {net,gp,cogs:sum(valid,'cogs'),qty:sum(valid,'qty'),gpPct:Math.abs(net)>1?gp/net:null};
}
const fmt=(n,p=false)=>Number.isFinite(n)?(p?100*n:n).toLocaleString('en-US',{maximumFractionDigits:p?1:2})+(p?'%':''):'—';
const cell=(v)=>'<td>'+v+'</td>';
const table=(labels,body)=>'<div class="pf-scroll"><table><thead><tr>'+labels.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
const change=(a,b)=>a!=null&&b>0?a/b-1:null;
function plot(rows){
  const values=rows.flatMap(x=>[x.net,x.gp]).filter(Number.isFinite);
  const high=Math.max(1,...values),low=Math.min(0,...values);
  const margins=rows.map(x=>x.gpPct).filter(Number.isFinite);
  const max=Math.max(.1,...margins),min=Math.min(0,...margins);
  const y=n=>200-174*(n-low)/(high-low);
  const width=822/Math.max(4,rows.length),bar=Math.min(28,width*.34);
  let svg='',last=null;
  for(let i=0;i<=4;i++){
    const h=200-43.5*i;
    svg+='<path d="M98 '+h+'H920" stroke="currentColor" opacity=".12"/><text x="90" text-anchor="end" y="'+(h+4)+'">'+fmt((low+(high-low)*i/4)/1e6)+'</text><text x="928" y="'+(h+4)+'">'+fmt(min+(max-min)*i/4,true)+'</text>';
  }
  svg+='<path d="M98 '+y(0)+'H920" stroke="currentColor" opacity=".45"/>';
  let line='';
  rows.forEach((r,i)=>{
    const x=509+(i-(rows.length-1)/2)*width;
    svg+='<g><title>'+r.p+' · VND '+fmt(r.net)+' · GP '+fmt(r.gp)+' · '+fmt(r.gpPct,true)+'</title>';
    [r.net,r.gp].forEach((v,k)=>{
      if(v!=null)svg+='<rect x="'+(x+(k?1:-bar-1))+'" y="'+Math.min(y(0),y(v))+'" width="'+bar+'" height="'+Math.abs(y(v)-y(0))+'" rx="3" fill="'+(v<0?'#e05a65':k?'#0eac99':'#4285ea')+'"/>';
    });
    svg+='<text text-anchor="middle" x="'+x+'" y="224">'+r.p.slice(5)+'/'+r.p.slice(2,4)+'</text></g>';
    if(r.gpPct==null){last=null;return;}
    const point=x+' '+(200-174*(r.gpPct-min)/(max-min));
    if(last)line+='<path d="M'+last+'L'+point+'" stroke-width="3" stroke="#e9a328"/>';
    line+='<circle cx="'+x+'" cy="'+point.split(' ')[1]+'" r="5" fill="#e9a328"><title>'+fmt(r.gpPct,true)+'</title></circle>';
    last=point;
  });
  return '<div class="pf-key"><b>● '+tr('Doanh thu','Revenue')+'</b><b>● GP</b><b>━ GP %</b> '+tr('Triệu VND · số âm màu đỏ','VND million · negative values in red')+'</div><div class="pf-chart"><svg viewBox="0 0 1024 240" role="img" aria-label="Revenue, GP, GP %">'+svg+line+'</svg></div>';
}
function invoices(res,key,id,esc){
  const lots=new Map();
  for(const d of res.detail||[]){
    if(d.kind==='CONS'||!d.line)continue;
    if(!lots.has(d.line))lots.set(d.line,[]);
    lots.get(d.line).push([d.srcPeriod,d.lid,d.pc,fmt(d.qty),fmt(d.tot)].join(' · '));
  }
  const lines=invoiceDetail(res).map((r,i)=>{
    if(id&&(key==='prod'?r.product.trim().toUpperCase()!==id.toUpperCase():custKey(r.customer)!==custKey(id)))return '';
    const s=res.sales[i];
    return '<tr>'+[r.invoice,r.customer,r.product,r.account,fmt(r.quantity),fmt(r.revenue),fmt(r.cogs),fmt(r.profit),r.status].map(v=>cell(esc(String(v)))).join('')+cell((lots.get(s.seq)||[r.lot||s.returnLid||'—']).map(v=>esc(v)).join('<br>'))+'</tr>';
  }).join('');
  return table(['Invoice',tr('Khách hàng','Customer'),tr('Mã SP','SKU'),'TK','Qty','VND','COGS','GP','Status','FIFO · Period / Lot / PC / Qty / VND'],lines);
}
export function performance(el,ctx,state,refresh){
  const root=el.querySelector('#pf');
  if(!root)return;
  const {period,get,db,esc,local=new Set()}=ctx;
  const dates=months(period,state.calendar);
  const series=dates.map(p=>{
    const res=get(p),pl=customerPL(res);
    return {p,res,...(pl?pl.total:db.get(p)?{net:db.get(p).net}:{})};
  });
  const valid=series.filter(x=>x.gp!=null);
  const rev=tr('Doanh thu','Revenue'),product=tr('Sản phẩm','Products'),customer=tr('Khách hàng','Customers');
  const button=(action,value,label,on=false)=>'<button type="button" data-pf="'+action+'" value="'+esc(String(value))+'" aria-pressed="'+on+'">'+label+'</button>';
  const select=(key,opts)=>'<select aria-label="'+key+'" data-opt="'+key+'">'+Object.entries(opts).map(([k,v])=>'<option value="'+k+'" '+(String(state[key])===k?'selected':'')+'>'+v+'</option>').join('')+'</select>';
  function draw(){
    const key=state.tab;
    const labels={net:rev,gp:'GP',gpPct:'GP %',cogs:'COGS',qty:'Qty',asp:'ASP',unit:'COGS / unit',profit:'GP / unit'};
    const groups=new Map();
    if(key)series.forEach(({res},i)=>{
      if(!res?.totals || !Array.isArray(res.sales))return;
      for(const r of (key==='prod'?productPL(res):customerPL(res)).rows){
        const id=key==='cust'?custKey(r.cust):r.prod;
        if(!groups.has(id))groups.set(id,{id,label:r[key],name:r.name,rows:Array(series.length).fill(null)});
        groups.get(id).rows[i]=r;
      }
    });
    const picked=groups.get(state.id);
    if(state.id&&!picked){state.id='';state.month=null;}
    const rows=picked?series.map(({p,res},i)=>({p,res,...picked.rows[i]})):series;
    const total=aggregate(rows),has=rows.filter(x=>x.net!=null);
    let out='<header><div><small>SVL / BUSINESS PERFORMANCE</small><h2>'+dates[0]+' → '+period+'</h2></div><div>'+button('year','fy','FY · Apr–Mar',!state.calendar)+button('year','cy','Jan–Dec',state.calendar)+'</div></header>'+
      '<div class="pf-tools">'+button('tab','',tr('Tổng quan','Overview'),!key)+button('tab','prod',product,key==='prod')+button('tab','cust',customer,key==='cust')+
      '<span>STEP 5 · '+valid.length+'/'+dates.length+' '+tr('tháng · GP và COGS lũy kế chỉ tính kỳ có STEP 5','months · YTD GP and COGS cover STEP 5 periods only')+'</span></div>';
    if(dates.some(p=>local.has(p)))out+='<p class="pf-alert">'+tr('STEP 5 chưa xác minh trên cloud · ','STEP 5 unverified on cloud · ')+dates.filter(p=>local.has(p)).join(', ')+'</p>';
    if(key)out+='<p>'+tr('Chi tiết chỉ gồm STEP 5, loại trừ tiêu dùng nội bộ. Chọn tên để xem xu hướng, chọn ô để xem hóa đơn.','STEP 5 only, excluding internal consumption. Select a name for trends or a cell for invoices.')+'</p>';
    if(picked)out+='<h3>'+esc(picked.label)+' '+button('clear','','×')+'</h3>';
    if(!key||picked){
      const now=rows.at(-1),prev=rows.at(-2);
      const warnings=[];
      if(now.gp<0)warnings.push(tr('Lỗ gộp','Gross loss'));
      if(prev?.gp!=null&&now.gp!=null&&now.net>prev.net&&now.gp<prev.gp)warnings.push(tr('Doanh thu tăng nhưng GP giảm','Revenue up, GP down'));
      if(now.gp==null)warnings.push(tr('Kỳ này chưa có GP','Current GP unavailable'));
      if(now.review)warnings.push(now.review+' REVIEW');
      if(warnings.length)out+='<div class="pf-alert">⚠ '+warnings.join(' · ')+'</div>';
      out+=plot(rows);
      const cells=r=>[fmt(r.net),fmt(r.cogs),fmt(r.gp),fmt(r.gpPct,true)].map(cell).join('');
      out+=table([tr('Tháng','Month'),rev+' · VND','COGS','GP','GP %','Δ '+rev+' MoM','Δ GP MoM',tr('Nguồn','Source')],rows.map((r,i)=>'<tr>'+cell(r.gp!=null?button('month',i,r.p):r.p)+cells(r)+cell(fmt(change(r.net,rows[i-1]?.net),true))+cell(fmt(change(r.gp,rows[i-1]?.gp),true))+cell(r.gp!=null?'STEP 5':r.net!=null?'Sales DB':'—')+'</tr>').join('')+
        (has.length>rows.filter(x=>x.gp!=null).length?'<tr class="pf-total">'+cell('YTD · '+has.length+'/'+dates.length)+cell(fmt(sum(has,'net')))+'<td colspan="6">STEP 5 + Sales DB</td></tr>':'')+
        '<tr class="pf-total">'+cell('YTD · STEP 5')+cells(total||{})+'<td colspan="3">GP % = Σ GP / Σ '+rev+' (STEP 5)</td></tr>');
    }
    if(state.month!=null&&series[state.month]?.res)out+='<h3>'+dates[state.month]+' · Invoice / FIFO '+button('close','','×')+'</h3>'+invoices(series[state.month].res,key,picked?.id,esc);
    if(key){
      const metric=state.metric;
      const value=(x,k)=>!x?null:['asp','unit','profit'].includes(k)?x.qty>0?x[{asp:'net',unit:'cogs',profit:'gp'}[k]]/x.qty:null:x[k];
      const list=[...groups.values()];
      for(const obj of list){
        obj.total=aggregate(obj.rows);
        const r=state.scope==='ytd'?obj.total:obj.rows.at(-1);
        const before=obj.rows.at(-2);
        obj.score=state.rank==='delta'?r&&before?r.gp-before.gp:null:value(r,state.rank);
        obj.base=r?.net;
      }
      const ranked=list.filter(o=>o.score!=null&&(!state.floor||o.base>=state.floor)).sort((a,b)=>b.score-a.score);
      const link=o=>button('pick',o.id,esc(o.label),state.id===o.id);
      const rank=(items,title)=>'<div><h3>'+title+'</h3>'+items.map(o=>'<div>'+link(o)+'<strong>'+fmt(o.score,state.rank==='gpPct')+'</strong></div>').join('')+'</div>';
      out+='<div class="pf-tools">'+select('rank',{net:rev,gp:'GP',gpPct:'GP %',delta:'Δ GP MoM'})+select('scope',{month:period,...(state.rank==='delta'?{}:{ytd:'YTD'})})+select('n',{5:'Top 5',10:'Top 10',20:'Top 20'})+'<label>'+tr('DT tối thiểu','Min revenue')+' <input data-opt="floor" type="number" min="0" value="'+state.floor+'"> VND</label></div><div class="pf-ranks">'+rank(ranked.slice(0,state.n),'Top')+rank(ranked.reverse().slice(0,state.n),'Bottom')+'</div>';
      if(key==='cust')for(const f of ['asp','unit','profit','qty'])delete labels[f];
      out+='<div class="pf-tools"><h3>'+(key==='prod'?product:customer)+' · '+list.length+'</h3>'+select('metric',labels)+'</div>';
      const scale=list.reduce((m,o)=>o.rows.reduce((v,r)=>Math.max(v,Math.abs(value(r,metric)||0)),m),1);
      out+=table([key==='prod'?product:customer,...dates,'YTD'],list.sort((a,b)=>b.total.net-a.total.net).map(o=>'<tr>'+cell(link(o)+(o.name?' '+esc(o.name):''))+o.rows.map((r,i)=>{
        const v=value(r,metric);
        return !r?cell('—'):'<td style="background:rgba('+(v<0?'220,65,80':'16,172,146')+','+(.04+.32*Math.abs(v||0)/scale)+')">'+button('cell',i,fmt(v,metric==='gpPct')).replace('<button','<button data-id="'+esc(o.id)+'"')+'</td>';
      }).join('')+cell(fmt(value(o.total,metric),metric==='gpPct'))+'</tr>').join(''));
    }
    root.innerHTML=out;
  }
  root.onchange=e=>{
    const k=e.target.dataset.opt;
    if(!k)return;
    state[k]=k==='floor'?Math.max(0,Number(e.target.value)||0):e.target.value;
    if(state.rank==='delta')state.scope='month';
    draw();
  };
  root.onclick=e=>{
    const b=e.target.closest('[data-pf]');
    if(!b)return;
    const action=b.dataset.pf;
    state.month=null;
    if(action==='year'){state.calendar=b.value==='cy';refresh();return;}
    if(action==='tab')Object.assign(state,{tab:b.value,id:'',metric:'net'});
    if(action==='clear')state.id='';
    if(action==='pick')state.id=b.value;
    if(action==='cell')state.id=b.dataset.id;
    if(action==='cell'||action==='month')state.month=Number(b.value);
    draw();
    if(state.month!=null)root.querySelector('[data-pf="close"]')?.parentElement.scrollIntoView({block:'start'});
    else if(action==='pick')root.scrollIntoView({block:'start'});
  };
  draw();
}
