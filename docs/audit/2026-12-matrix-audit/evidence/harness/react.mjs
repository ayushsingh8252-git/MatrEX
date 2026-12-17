import { createElement as h, useState } from "react"; import { createRoot } from "react-dom/client"; import { SPEC } from "./spec.mjs";
function App(){ const [v,set]=useState({}); window.__state=v; const up=(i,x)=>set(s=>({...s,[i]:x}));
 return h("form",{onSubmit:e=>e.preventDefault()},SPEC.map(([g,l,t,o],i)=>{const id="f"+i,c={id,name:id,value:v[i]??"",onChange:e=>up(i,e.target.value)};
  if(t==="radio")return h("fieldset",{key:i},h("legend",null,l+" *"),o.map(x=>h("label",{key:x},h("input",{type:"radio",name:id,value:x,checked:v[i]===x,onChange:()=>up(i,x)}),x)));
  if(t==="checkbox")return h("div",{key:i},h("label",null,h("input",{type:"checkbox",id,name:id,checked:!!v[i],onChange:e=>up(i,e.target.checked?"on":"")}),l));
  if(t==="file")return h("div",{key:i},h("label",{htmlFor:id},l),h("input",{type:"file",id,name:id,onChange:e=>up(i,e.target.files[0]?.name)}));
  return h("div",{key:i},h("label",{htmlFor:id},l+" *"),t==="select"?h("select",c,o.map(x=>h("option",{key:x,value:x==="Select"?"":x},x))):t==="textarea"?h("textarea",c):h("input",{...c,type:t}))}),h("button",{type:"submit"},"Submit Application")); }
createRoot(document.getElementById("root")).render(h(App));
