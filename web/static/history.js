import {request} from './api.js';
import {$,node} from './dom.js';

const operation={apply:'应用',rollback:'回退',baseline:'原始基线'};
export function initHistory(meta,{openEditor,loadCandidate,isBusy,fieldLabels}){
 let loading=false,sequence=0;
 const note=(text,error=false)=>{const p=$('history-notice');p.textContent=text;p.className=error?'error':'';};
 function button(text,callback){const b=node('button',text);b.type='button';b.addEventListener('click',callback);return b;}
 async function detail(version){
  if(isBusy())return;
  const seq=++sequence;note('正在读取版本详情…');
  try{
   const value=await request(`/api/rules/history/${encodeURIComponent(version)}`);if(seq!==sequence)return;
   const box=node('section',undefined,'history-version-detail');
   box.append(node('h3',`版本 ${value.version}`),node('p',`${operation[value.operation]||value.operation} · ${value.at?new Date(value.at).toLocaleString('zh-CN',{hour12:false}):'创建时间未知'} · ${value.rule_count} 条规则`));
   if(value.source_version)box.append(node('p',`回退来源 ${value.source_version}`));
   const old=new Map(meta.rules.map(r=>[r.id,r]));const target=new Map(value.rules.map(r=>[r.id,r]));
   const differences=[];
   for(const id of new Set([...old.keys(),...target.keys()])){
    const before=old.get(id),after=target.get(id);
    const changes=Object.keys(fieldLabels).filter(key=>before?.[key]!==after?.[key]);if(!changes.length)continue;
    const card=node('div',undefined,'history-difference');card.append(node('strong',`${!before?'新增':!after?'删除':'修改'} · ${id}`),node('pre',changes.map(key=>`${fieldLabels[key]}：${JSON.stringify(before?.[key])??'不存在'} → ${JSON.stringify(after?.[key])??'不存在'}`).join('\n')));differences.push(card);
   }
   box.append(node('h3','相对当前页面规则的差异'));box.append(...differences);
   if(!differences.length)box.append(node('p','规则内容与当前页面一致。','muted'));
   const raw=node('details');raw.append(node('summary','查看完整目标规则'),node('pre',JSON.stringify(value.rules,null,2)));box.append(raw);
   box.append(button(meta.rules_write_enable?'载入为回退候选（替换当前草稿）':'载入为只读预览草稿（替换当前草稿）',()=>{
    if(isBusy())return;
    loadCandidate(value);$('rule-history-panel').hidden=true;
   }));
   $('history-detail').replaceChildren(box);note('详情已加载 · 正式规则未修改');
  }catch(error){if(seq===sequence){$('history-detail').replaceChildren();note(error.message,true);}}
 }
 async function refresh(){
  if(loading||isBusy())return;
  const seq=++sequence;loading=true;$('refresh-history').disabled=true;$('history-detail').replaceChildren();note('正在读取保留的规则版本…');
  try{
   const result=await request('/api/rules/history');if(seq!==sequence)return;
   $('history-list').replaceChildren(...result.versions.map(v=>{
    const b=button('',()=>detail(v.version));b.className='history-version';
    b.append(node('strong',`${operation[v.operation]||v.operation} · ${v.rule_count} 条`),node('code',v.version),node('small',v.at?new Date(v.at).toLocaleString('zh-CN',{hour12:false}):'创建时间未知'));
    if(v.version===result.current_version)b.append(node('small','当前版本'));else if(v.digest===result.current_digest)b.append(node('small','规则内容与当前一致'));
    return b;
   }));
   note(result.versions.length?`共 ${result.versions.length} 个保留版本，选择一项查看详情。`:'尚无已提交的规则变更记录。');
  }catch(error){if(seq===sequence){$('history-list').replaceChildren();note(error.message,true);}}
  finally{loading=false;$('refresh-history').disabled=false;}
 }
 const openHistory=()=>{openEditor();$('rule-history-panel').hidden=false;refresh();};
 $('view-history').addEventListener('click',openHistory);$('editor-history').addEventListener('click',openHistory);
 $('refresh-history').addEventListener('click',refresh);
 $('close-history').addEventListener('click',()=>{sequence++;$('rule-history-panel').hidden=true;});
}
