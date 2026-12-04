import {request} from './api.js';
import {$,node,badge,labels,dateLabel} from './dom.js';
import {initHistory} from './history.js';

// Drafts are page-local. Application is explicitly reviewed and version checked.
export function initRuleEditor(meta,getQuery,onApplied=()=>{}){
 let draft=null, revision=0, result=null, previewQuery=null, busy=false,rollbackTarget=null;
 const numeric=['level','start','end','duration','times'];
 const titles={id:'稳定 ID',name:'名称',content:'条件表达式',level:'等级',mutex:'互斥',start:'开始（秒，0 不限）',end:'结束（秒，0 不限）',duration:'窗口（秒，0 按 1 秒）',times:'次数（严格大于）'};
 const notice=(text,error=false)=>{const el=$('draft-notice');el.textContent=text;el.className=error?'error':'';};
 const invalidate=(preserveTarget=false)=>{revision++;result=null;if(!preserveTarget){rollbackTarget=null;$('rollback-candidate').hidden=true;}$('preview-panel').hidden=true;$('apply-review').hidden=true;$('review-apply').disabled=true;notice('未应用 · 草稿已修改，请重新校验或预览');};
 const writeStatus=()=>{$('write-status').textContent=meta.rules_write_enable?'正式应用已启用 · 先对比效果，再检查应用差异': '正式应用未启用 · 仍可编辑草稿、校验和预览';};
 writeStatus();
 const newID=()=>`draft-${[...crypto.getRandomValues(new Uint32Array(4))].map(n=>n.toString(16).padStart(8,'0')).join('')}`;
 function button(text,action){const b=node('button',text);b.type='button';b.addEventListener('click',action);return b;}
 function render(){
  $('draft-list').replaceChildren(...draft.map((rule,index)=>{
   const card=node('section',undefined,'draft-card');const heading=node('div',undefined,'detail-heading');
   heading.append(node('h3',`${index+1}. ${rule.name||rule.id}`),button('复制',()=>{draft.splice(index+1,0,{...rule,id:newID(),name:`${rule.name} 副本`});invalidate();render();}),button('删除',()=>{draft.splice(index,1);invalidate();render();}));card.append(heading);
   const fields=node('div',undefined,'draft-fields');
   for(const key of Object.keys(titles)){
    const label=node('label',titles[key]);const input=node(key==='content'?'textarea':'input');input.setAttribute('aria-label',`规则 ${index+1} ${titles[key]}`);input.id=`draft-${index}-${key}`;
    if(key==='mutex'){input.type='checkbox';input.checked=rule[key];}
    else {if(numeric.includes(key)){input.type='number';input.step='1';if(key!=='level')input.min='0';}input.value=rule[key];}
    if(key==='id')input.readOnly=true;
    if(key==='content'){input.rows=3;label.className='expression-field';input.spellcheck=false;}
    input.addEventListener('input',()=>{rule[key]=key==='mutex'?input.checked:numeric.includes(key)?(input.value===''?null:Number(input.value)):input.value;invalidate();});
    label.append(input);fields.append(label);
   }
   card.append(fields);return card;
  }));
  if(!draft.length)$('draft-list').append(node('p','草稿为空：预览将使用空规则集。','muted'));
 }
 function payload(){
  for(const [index,r] of draft.entries())for(const key of numeric)if(!Number.isSafeInteger(r[key]))throw new Error(`规则 ${index+1}：${titles[key]} 必须是安全整数`);
  return structuredClone(draft);
 }
 function showValidation(v){
  for(const el of $('draft-list').querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
  if(v.valid){notice('校验通过 · 草稿尚未应用');return true;}
  notice(v.errors.map(e=>`规则 ${e.index+1} / ${titles[e.field]||e.field}${e.line?` 第 ${e.line} 行 ${e.column} 列`:''}：${e.message}`).join('\n'),true);
  for(const e of v.errors)$(`draft-${e.index}-${e.field}`)?.setAttribute('aria-invalid','true');
  return false;
 }
 async function run(preview,page=1,paging=false){
  if(busy)return;
  const version=revision;
  try{
   const rules=payload();busy=true;for(const id of ['validate-rules','preview-rules','preview-prev','preview-next'])$(id).disabled=true;
   notice(preview?'正在使用同一批日志计算正式规则和草稿规则…':'正在校验…');
   const validation=await request('/api/rules/validate',{rules});if(version!==revision)return;if(!showValidation(validation))return;
   if(!preview)return;
   const q=paging?{...previewQuery,page}:{...getQuery(),page:1};
   if(!Number.isFinite(q.start)||!Number.isFinite(q.end)||q.start>=q.end)throw new Error('请选择有效且递增的时间范围');
   const next=await request('/api/rules/preview',{rules,query:q});if(version!==revision)return;
   if(next.base_version!==meta.version){
    Object.assign(meta,await request('/api/meta'));writeStatus();await onApplied();
    if(version!==revision)return;
    if(meta.version!==next.base_version){result=null;updatePages();throw new Error('正式基线在计算期间再次变化，请重新预览');}
   }
   result=next;previewQuery=structuredClone(q);drawPreview();notice('预览完成 · 正式规则未修改');$('preview-panel').scrollIntoView({block:'start'});
  }catch(error){if(version===revision)notice(error.message,true);}
  finally{busy=false;for(const id of ['validate-rules','preview-rules'])$(id).disabled=false;updatePages();}
 }
 function summary(title,counts){const box=node('div',undefined,'compare-summary');box.append(node('h3',title));for(const [key,count] of Object.entries(counts))box.append(badge(key,`${labels[key]} ${count}`));return box;}
 function updatePages(){const pages=result?Math.max(1,Math.ceil(result.total/result.page_size)):1;$('preview-prev').disabled=busy||!result||result.page<=1;$('preview-next').disabled=busy||!result||result.page>=pages;$('review-apply').disabled=busy||!result||!meta.rules_write_enable;}
 function drawPreview(){
  if(!result)return;
  $('preview-panel').hidden=false;
  $('preview-note').textContent=`基线 ${result.base_version} · ${dateLabel(result.start)} — ${dateLabel(result.end)} · 完整计算 ${result.computed} 条 / 筛选后 ${result.total} 条 / 变化 ${result.changed} 条。规则与状态筛选以草稿侧为准。分页重新获取同一时间范围，数据源可能变化。`;
  $('preview-counts').replaceChildren(summary('正式规则',result.before),summary('草稿规则',result.after));
  const ids=[...new Set([...Object.keys(result.before_rules),...Object.keys(result.after_rules)])];
  $('preview-rule-counts').replaceChildren(...ids.map(id=>{
   const row=node('div',undefined,'rule-comparison');row.append(node('strong',id));
   for(const [title,counts] of [['正式',result.before_rules[id]],['草稿',result.after_rules[id]]])row.append(node('span',counts?`${title}：不匹配 ${counts.unmatched} / 未达 ${counts.pending} / 达到 ${counts.hit}`:`${title}：无此规则`));return row;
  }));
  const rows=result.rows.filter(r=>!$('changes-only').checked||r.changed);
  $('preview-rows').replaceChildren(...rows.map(pair=>{
   const tr=node('tr',undefined,pair.changed?'comparison-changed':'');tr.append(node('td',`#${pair.id+1} · ${dateLabel(pair.after.time)}`));
   for(const row of [pair.before,pair.after]){const td=node('td');td.append(badge(row.state));tr.append(td);}
   const td=node('td');const details=node('details');details.append(node('summary',pair.changed?'有变化 · 展开日志与规则':'无变化 · 展开日志与规则'),node('pre',JSON.stringify({data:pair.after.data,正式规则:pair.before.rules,草稿规则:pair.after.rules},null,2)));td.append(details);tr.append(td);return tr;
  }));
  $('preview-empty').hidden=rows.length!==0;$('preview-page').textContent=`第 ${result.page} / ${Math.max(1,Math.ceil(result.total/result.page_size))} 页`;updatePages();
 }
 function openEditor(){if(draft===null){draft=structuredClone(meta.rules);render();}if(!$('rule-editor').open)$('rule-editor').showModal();}
 $('edit-rules').addEventListener('click',openEditor);
 initHistory(meta,{openEditor,fieldLabels:titles,isBusy:()=>busy,loadCandidate:value=>{
  invalidate();draft=structuredClone(value.rules);rollbackTarget={version:value.version,digest:value.digest};render();
  $('rollback-candidate').hidden=false;$('rollback-candidate').textContent=`回退候选 ${value.version} · 编辑任何字段后将转为普通草稿。`;
  notice('历史版本已载入草稿，正式规则未修改。请先对比效果，再检查差异。');
 }});
 $('close-editor').addEventListener('click',()=>$('rule-editor').close());
 $('add-rule').addEventListener('click',()=>{draft.push({id:newID(),name:'新规则',content:'',level:0,mutex:false,start:0,end:0,duration:0,times:0});invalidate();render();});
 $('discard-rules').addEventListener('click',()=>{draft=structuredClone(meta.rules);invalidate();render();notice('已取消全部修改，恢复正式规则');});
 $('validate-rules').addEventListener('click',()=>run(false));$('preview-rules').addEventListener('click',()=>run(true));
 $('preview-prev').addEventListener('click',()=>run(true,result.page-1,true));$('preview-next').addEventListener('click',()=>run(true,result.page+1,true));
 $('changes-only').addEventListener('change',drawPreview);
 let reviewed=null;
 $('review-apply').addEventListener('click',()=>{
  if(busy||!result||!meta.rules_write_enable)return;
  if(result.base_version!==meta.version){notice('正式规则已变化，请刷新基线后重新预览',true);return;}
  reviewed={rules:payload(),base_version:result.base_version,revision,rollback:rollbackTarget?{...rollbackTarget}:null};
  const before=new Map(meta.rules.map(r=>[r.id,r]));const after=new Map(reviewed.rules.map(r=>[r.id,r]));
  const rows=[];
  for(const id of new Set([...before.keys(),...after.keys()])){
   const old=before.get(id),next=after.get(id);
   const changes=Object.keys(titles).filter(key=>old?.[key]!==next?.[key]);if(!changes.length)continue;
   const card=node('section',undefined,'draft-card');card.append(node('h3',`${!old?'新增':!next?'删除':'修改'} · ${id}`));
   card.append(node('pre',changes.map(key=>`${titles[key]}：${JSON.stringify(old?.[key])??'不存在'} → ${JSON.stringify(next?.[key])??'不存在'}`).join('\n')));rows.push(card);
  }
  $('apply-diff').replaceChildren(...rows);$('confirm-apply').disabled=!rows.length;
  if(!rows.length)$('apply-diff').append(node('p','规则没有变化，无需应用。'));
  $('apply-title').textContent=reviewed.rollback?'确认回退规则版本':'确认正式规则变更';$('confirm-apply').textContent=reviewed.rollback?'确认回退并生成新版本':'确认保存并应用';
  $('apply-baseline').textContent=`基线版本 ${reviewed.base_version} · 整套规则 ${meta.rules.length} → ${reviewed.rules.length} 条${reviewed.rollback?' · 回退来源 '+reviewed.rollback.version:''}`;
  $('apply-review').hidden=false;$('apply-review').scrollIntoView({block:'start'});
 });
 $('cancel-apply').addEventListener('click',()=>{$('apply-review').hidden=true;reviewed=null;});
 $('confirm-apply').addEventListener('click',async()=>{
  if(busy||!reviewed||reviewed.revision!==revision)return;
  busy=true;for(const el of $('rule-editor').querySelectorAll('button,input,textarea'))el.disabled=true;
  let applied=null;
  try{
   applied=reviewed.rollback?await request('/api/rules/rollback',{base_version:reviewed.base_version,target_version:reviewed.rollback.version,target_digest:reviewed.rollback.digest}):await request('/api/rules/apply',{base_version:reviewed.base_version,rules:reviewed.rules});
   Object.assign(meta,await request('/api/meta'));draft=structuredClone(meta.rules);invalidate();render();writeStatus();await onApplied();
   notice(`已保存并应用版本 ${applied.version} · 静默重算缓存 ${applied.recomputed} 条${applied.warning?' · '+applied.warning:''}`);
  }catch(error){
   if(applied){invalidate();notice(`版本 ${applied.version} 已应用，但页面刷新失败，请重新加载页面。${applied.warning||''}`,true);}
   else if(error.status===409){
    invalidate(true);
    try{Object.assign(meta,await request('/api/meta'));writeStatus();await onApplied();}catch{}
    notice('应用冲突：正式规则或磁盘配置已变化。草稿已保留，请重新对比基线；若磁盘由外部编辑，请重启服务加载后再操作。',true);
   }else {invalidate();notice(`应用未完成或结果未确认：${error.message}。请刷新正式基线检查结果后再操作。`,true);}
  }finally{reviewed=null;busy=false;for(const el of $('rule-editor').querySelectorAll('button,input,textarea'))el.disabled=false;updatePages();}
 });
}
