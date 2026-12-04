import {request} from './api.js';
import {$,node,badge,labels,localInput,dateLabel,field,highlight} from './dom.js';
import {renderChart} from './chart.js';
import {initRuleEditor} from './rules.js';
const state={meta:null,result:null,filters:[],columns:[],fields:new Set(),page:1,loading:false,sequence:0,detail:null};
let timer;
function showError(error){$('notice').className='error';$('notice').textContent=error.message||String(error);}
function setRange(start,end){$('start').value=localInput(start);$('end').value=localInput(end);}
function query(){return {start:new Date($('start').value).getTime(),end:new Date($('end').value).getTime(),keyword:$('keyword').value.trim(),rule:$('rule').value,state:$('state').value,filters:state.filters,page:state.page,page_size:Number($('page-size').value)};}
async function load(reset=true){
 if(!state.meta)return;
 if(reset)state.page=1;
 const q=query();
 if(!Number.isFinite(q.start)||!Number.isFinite(q.end)||q.start>=q.end){showError(new Error('请选择有效且递增的时间范围'));return;}
 const sequence=++state.sequence;state.loading=true;document.body.classList.add('loading');$('refresh').disabled=true;
 $('notice').className='';$('notice').textContent='正在查询并计算规则…';
 try{
  const result=await request('/api/query',q);if(sequence!==state.sequence)return;
  if(result.version!==state.meta.version){state.meta.version=result.version;state.meta.rules=result.rule_definitions;syncRuleChoices();}
  state.result=result;Object.keys(result.fields).forEach(key=>state.fields.add(key));render(q);
  $('notice').textContent=`查询完成 · ${new Date().toLocaleTimeString('zh-CN',{hour12:false})} · 时间范围左开右闭 · 单次最多 ${state.meta.max_logs.toLocaleString()} 条`;
 }catch(error){if(sequence===state.sequence){showError(error);$('computed').textContent='查询失败，以下保留上次结果';}}
 finally{if(sequence===state.sequence){state.loading=false;document.body.classList.remove('loading');$('refresh').disabled=false;}}
}
function render(q){
 const r=state.result;$('total').textContent=r.total.toLocaleString();$('computed').textContent=`完整范围计算 ${r.computed.toLocaleString()} 条 · 筛选后 ${r.total.toLocaleString()} 条`;
 $('range-label').textContent=`${dateLabel(q.start)} — ${dateLabel(q.end)}`;
 $('summary').replaceChildren(...Object.entries(r.counts).map(([key,count])=>badge(key,`${labels[key]} ${count}`)));
 renderChart(r.buckets,(start,end)=>{setRange(start,end);$('preset').value='custom';load();});
 renderTable(q);renderFields();renderRules();renderChips();
 const pages=Math.max(1,Math.ceil(r.total/r.page_size));$('page-info').textContent=`第 ${r.page} / ${pages} 页`;$('prev').disabled=r.page<=1;$('next').disabled=r.page>=pages;
}
function renderTable(q){
 const head=node('tr');for(const col of ['时间 ↓','状态','规则',...state.columns])head.append(node('th',col));$('thead').replaceChildren(head);
 const rows=state.result.rows.map(row=>{
  const tr=node('tr',undefined,`log-row ${row.state}`);tr.tabIndex=0;tr.setAttribute('aria-label',`${dateLabel(row.time)} ${labels[row.state]}，展开日志详情`);
  tr.append(node('td',`›  ${dateLabel(row.time)}`));const status=node('td');status.append(badge(row.state));tr.append(status);
  const rules=node('td');for(const [id,kind] of Object.entries(row.rules)){const info=state.meta.rules.find(r=>r.id===id);rules.append(badge(kind,info?.name||id));}if(!rules.childNodes.length)rules.textContent='—';tr.append(rules);
  for(const key of state.columns){const value=field(row.data,key);const text=value===undefined?'—':typeof value==='object'?JSON.stringify(value):String(value);const td=node('td');td.title=text;highlight(td,text,q.keyword);tr.append(td);}
  tr.addEventListener('click',()=>openDetail(row));tr.addEventListener('keydown',e=>{if(e.key==='Enter')openDetail(row);});return tr;
 });$('tbody').replaceChildren(...rows);$('empty').hidden=rows.length!==0;
}
function renderFields(){
 const search=$('field-search').value.toLowerCase();const list=[];
 for(const key of [...state.fields].sort()){
  if(!key.toLowerCase().includes(search))continue;
  const box=node('div',undefined,'field');const label=node('label');const check=node('input');check.type='checkbox';check.checked=state.columns.includes(key);
  check.addEventListener('change',()=>{state.columns=check.checked?[...state.columns,key]:state.columns.filter(x=>x!==key);renderTable(query());});label.append(check,document.createTextNode(key));box.append(label);
  const values=node('div',undefined,'field-values');for(const item of (state.result?.fields[key]||[]).slice(0,3)){const b=node('button',undefined,'field-value');b.type='button';b.title=`筛选 ${key} = ${item.value}`;b.append(node('span',item.value||'空值'),node('b',item.count));b.addEventListener('click',()=>addFilter(key,'eq',item.value));values.append(b);}box.append(values);list.push(box);
 }
 $('fields').replaceChildren(...list);$('field-names').replaceChildren(...[...state.fields].sort().map(key=>{const o=node('option');o.value=key;return o;}));
}
function renderRules(){
 $('rules-list').replaceChildren(...state.meta.rules.map(rule=>{
  const card=node('button',undefined,`rule-card ${$('rule').value===rule.id?'active':''}`);card.type='button';card.append(node('strong',rule.name||rule.id),node('small',`${rule.id} · 等级 ${rule.level}${rule.mutex?' · 互斥':''}`),node('code',rule.content),node('small',`${rule.duration} 秒内 > ${rule.times} 次`));
  if(rule.start||rule.end)card.append(node('small',`生效时间（秒）：${rule.start||'不限'} — ${rule.end||'不限'}`));
  const stats=node('div',undefined,'rule-stats');const counts=state.result?.rules[rule.id];if(counts){stats.append(badge('pending',`未达 ${counts.pending}`),badge('hit',`达到 ${counts.hit}`));}card.append(stats);card.title='统计基于筛选后的全部日志，不是阈值窗口计数';
  card.addEventListener('click',()=>{$('rule').value=$('rule').value===rule.id?'':rule.id;load();});return card;
 }));if(!state.meta.rules.length)$('rules-list').append(node('p','配置中没有规则','muted'));
}
function addFilter(key,op,value){
 const existing=state.filters.find(f=>f.field===key&&f.op===op);
 if(existing){if(!existing.values.includes(value))existing.values.push(value);}else state.filters.push({field:key,op,values:[value]});
 renderChips();load();
}
function renderChips(){
 $('chips').replaceChildren(...state.filters.map((filter,index)=>{const op={eq:'等于',ne:'不等于',contains:'包含'}[filter.op];const b=node('button',`${filter.field} ${op} ${filter.values.join(' 或 ')} ×`,'chip');b.type='button';b.addEventListener('click',()=>{state.filters.splice(index,1);renderChips();load();});return b;}));
}
function openDetail(row){
 state.detail=row;$('detail-json').textContent=JSON.stringify(row.data,null,2);$('copy').textContent='复制 JSON';
 $('detail-note').textContent=`${dateLabel(row.time)} · ${labels[row.state]} · 引擎告警资格：${row.alert_eligible?'是':'否'}（不代表已发送通知）`;
 const rules=state.meta.rules.map(rule=>badge(row.rules[rule.id]||'unmatched',`${rule.name||rule.id}：${labels[row.rules[rule.id]||'unmatched']}`));$('detail-rules').replaceChildren(...rules);
 $('detail-fields').replaceChildren(...Object.entries(row.data).filter(([,v])=>v===null||typeof v!=='object').map(([key,value])=>{const b=node('button',`＋ ${key}: ${value}`);b.type='button';b.addEventListener('click',()=>{$('detail').close();addFilter(key,'eq',String(value??''));});return b;}));$('detail').showModal();
}
$('query-form').addEventListener('submit',e=>{e.preventDefault();load();});
for(const id of ['rule','state','page-size'])$(id).addEventListener('change',()=>load());
for(const id of ['start','end'])$(id).addEventListener('change',()=>{$('preset').value='custom';});
$('preset').addEventListener('change',()=>{
 const value=$('preset').value;if(value==='custom')return;
 if(value==='default'){
  if(state.meta.source==='Mock')setRange(state.meta.start,state.meta.end);else{const now=Date.now();setRange(now-(state.meta.end-state.meta.start),now);}
 }else{const end=state.meta.source==='Mock'?state.meta.end:Date.now();setRange(end-Number(value)*1000,end);}load();
});
$('clear').addEventListener('click',()=>{state.filters=[];$('keyword').value='';$('rule').value='';$('state').value='';renderChips();load();});
$('field-search').addEventListener('input',renderFields);
$('filter-form').addEventListener('submit',e=>{e.preventDefault();addFilter($('filter-field').value.trim(),$('filter-op').value,$('filter-value').value);$('filter-value').value='';});
$('fields-tab').addEventListener('click',()=>switchTab(false));$('rules-tab').addEventListener('click',()=>switchTab(true));
function switchTab(rules){$('fields-panel').hidden=rules;$('rules-panel').hidden=!rules;$('fields-tab').classList.toggle('active',!rules);$('rules-tab').classList.toggle('active',rules);}
$('prev').addEventListener('click',()=>{state.page--;load(false);});$('next').addEventListener('click',()=>{state.page++;load(false);});
$('auto').addEventListener('change',()=>{clearInterval(timer);if($('auto').checked)timer=setInterval(()=>{if(state.loading)return;if(state.meta.source==='ES'&&$('preset').value!=='custom'){const window=new Date($('end').value)-new Date($('start').value);setRange(Date.now()-window,Date.now());}load();},30000);});
$('close-detail').addEventListener('click',()=>$('detail').close());
$('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(JSON.stringify(state.detail.data,null,2));$('copy').textContent='已复制';}catch{$('copy').textContent='复制失败，请手动选择 JSON';}});
async function init(){
 try{state.meta=await request('/api/meta');state.columns=state.meta.columns?.length?[...state.meta.columns]:['component','chain','message'];state.columns.forEach(c=>state.fields.add(c));
 $('source').textContent=`${state.meta.source} 数据源`;$('rule-count').textContent=state.meta.rules.length;$('time-field').textContent=`时间字段 ${state.meta.time_field}`;$('timezone').textContent=Intl.DateTimeFormat().resolvedOptions().timeZone;
 initRuleEditor(state.meta,query,async()=>{
  syncRuleChoices();await load();
 });
 $('work-mode').textContent=state.meta.rules_write_enable?'规则应用已启用':'只读工作台';
 for(const rule of state.meta.rules){const option=node('option',rule.name||rule.id);option.value=rule.id;$('rule').append(option);}
 setRange(state.meta.start,state.meta.end);if(state.meta.empty){$('notice').textContent='Mock 文件为空，请更换文件并重启。';$('refresh').disabled=true;renderFields();renderRules();return;}await load();
 }catch(error){showError(error);}
}
function syncRuleChoices(){
 const selected=$('rule').value;$('rule').replaceChildren(new Option('全部规则',''),...state.meta.rules.map(r=>new Option(r.name||r.id,r.id)));
 if(state.meta.rules.some(r=>r.id===selected))$('rule').value=selected;
 $('rule-count').textContent=state.meta.rules.length;$('work-mode').textContent=state.meta.rules_write_enable?'规则应用已启用':'只读工作台';
}
init();
