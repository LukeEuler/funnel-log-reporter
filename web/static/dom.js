export const $ = id => document.getElementById(id);
export const labels = {unmatched:'不匹配',pending:'匹配 · 未达阈值',hit:'达到阈值'};
export function node(tag, text, className) {const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
export function badge(state,text) {return node('span',text||labels[state],`badge ${state}`);}
export function localInput(ms){const d=new Date(ms);return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,23);}
export function dateLabel(ms){return new Date(ms).toLocaleString('zh-CN',{hour12:false})+'.'+String(ms%1000).padStart(3,'0');}
export function field(data,key){if(Object.hasOwn(data,key))return data[key];return key.split('.').reduce((v,k)=>v?.[k],data);}
export function highlight(el,text,keyword){
 text=String(text);const index=keyword?text.toLowerCase().indexOf(keyword.toLowerCase()):-1;
 if(index<0){el.textContent=text;return;}
 el.append(document.createTextNode(text.slice(0,index)),node('mark',text.slice(index,index+keyword.length)),document.createTextNode(text.slice(index+keyword.length)));
}
