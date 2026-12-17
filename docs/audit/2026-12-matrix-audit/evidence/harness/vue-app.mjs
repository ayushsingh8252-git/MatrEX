const { createApp, reactive, h } = window.Vue; import { SPEC } from "./spec.mjs"; const v=reactive({}); window.__state=v;
createApp({render(){return h("form",{onSubmit:e=>e.preventDefault()},[...SPEC.map(([g,l,t,o],i)=>{const id="f"+i,c={id,name:id,value:v[i]??"",onInput:e=>v[i]=e.target.value,onChange:e=>v[i]=e.target.value};
 if(t==="radio")return h("fieldset",[h("legend",l+" *"),...o.map(x=>h("label",[h("input",{type:"radio",name:id,value:x,checked:v[i]===x,onChange:()=>v[i]=x}),x]))]);
 if(t==="checkbox")return h("div",[h("label",[h("input",{type:"checkbox",id,name:id,checked:!!v[i],onChange:e=>v[i]=e.target.checked?"on":""}),l])]);
 if(t==="file")return h("div",[h("label",{for:id},l),h("input",{type:"file",id,name:id,onChange:e=>v[i]=e.target.files[0]?.name})]);
 return h("div",[h("label",{for:id},l+" *"),t==="select"?h("select",c,o.map(x=>h("option",{value:x==="Select"?"":x},x))):t==="textarea"?h("textarea",c):h("input",{...c,type:t})])}),h("button",{type:"submit"},"Submit Application")])}}).mount("#root");
