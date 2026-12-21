import {resumeStructure} from "./resumeStructure";

export type Rule = {
  source:string; title:string; visible:boolean; note:string;
  count:"source"|"flexible"|number;
  wording:"original"|"rewrite"|"tailor";
  bold:"source"|"auto"|"required"|"none";
};

export function defaultRule(title:string, added=false):Rule {
  return {source:added?"":title,title,visible:true,note:"",count:added?"flexible":"source",wording:added?"tailor":"rewrite",bold:added?"auto":"source"};
}

export function sections(md:string) {
  return md.replace(/<!--[\s\S]*?-->/g,"").split(/(?=^##[ \t]+\S)/m)
    .filter(s=>/^##[ \t]+\S/.test(s)).map(block=>({block,title:block.split("\n")[0].slice(2).trim()}));
}

export function reconcile(md:string, saved:Rule[]) {
  const source=sections(md);
  const rules=saved.filter(r=>r.source?source.some(s=>s.title===r.source):!source.some(s=>s.title===r.title));
  return [...rules,...source.filter(s=>!rules.some(r=>r.source===s.title)).map(s=>defaultRule(s.title))];
}

export function buildLayout(md:string, saved:Rule[]) {
  if (!saved.length) return {template:md,rules:[] as Rule[]};
  const blocks=sections(md);
  const rules:Rule[]=[];
  const template=reconcile(md,saved).filter(r=>r.visible).map(r=>{
    const block=blocks.find(b=>b.title===r.source)?.block ?? "## "+r.title+"\n";
    const parts=resumeStructure(block);
    parts.forEach((s,i)=>rules.push(i===0 && parts.length>1 && !s.count ? {...r,count:"source"} : r));
    return block.trimEnd();
  }).join("\n\n");
  return {template,rules};
}
