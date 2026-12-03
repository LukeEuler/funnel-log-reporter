import {$} from './dom.js';
const ns='http://www.w3.org/2000/svg';
function svgNode(tag,attrs){const el=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);return el;}
export function renderChart(buckets,onSelect){
 const svg=svgNode('svg',{viewBox:'0 0 1000 170',role:'img','aria-label':'日志按时间与规则状态分布'});
 const max=Math.max(1,...buckets.map(b=>b.unmatched+b.pending+b.hit));
 for(let i=0;i<3;i++){
  const y=130-i*55;svg.append(svgNode('line',{x1:32,y1:y,x2:995,y2:y,class:'grid'}));
  const text=svgNode('text',{x:0,y:y+4});text.textContent=String(Number((max*i/2).toFixed(1)));svg.append(text);
 }
 const width=960/Math.max(1,buckets.length);
 buckets.forEach((b,i)=>{
  const g=svgNode('g',{role:'button',tabindex:0,'aria-label':`${new Date(b.start).toLocaleTimeString()}，${b.unmatched+b.pending+b.hit} 条，点击查看`});
  const title=svgNode('title',{});title.textContent=`${new Date(b.start).toLocaleString()} – ${new Date(b.end).toLocaleTimeString()}\n不匹配 ${b.unmatched} · 未达阈值 ${b.pending} · 达到阈值 ${b.hit}`;g.append(title);
  let y=130;
  for(const state of ['unmatched','pending','hit']){const height=b[state]/max*110;y-=height;g.append(svgNode('rect',{x:34+i*width,y,width:Math.max(2,width-4),height,class:state}));}
  g.append(svgNode('rect',{x:34+i*width,y:15,width:width-2,height:115,fill:'transparent'}));
  const select=()=>onSelect(b.start,b.end);g.addEventListener('click',select);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select();}});svg.append(g);
 });
 if(buckets.length){for(const index of [0,Math.floor(buckets.length/2),buckets.length-1]){const t=svgNode('text',{x:34+index*width,y:158,'text-anchor':index===buckets.length-1?'end':'start'});t.textContent=new Date(buckets[index].start).toLocaleTimeString('zh-CN',{hour12:false});svg.append(t);}}
 $('chart').replaceChildren(svg);
}
