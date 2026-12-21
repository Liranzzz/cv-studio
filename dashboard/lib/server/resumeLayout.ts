import fs from "node:fs";
import path from "node:path";
import {CV_DIR} from "./folders";
import {buildLayout, sections, type Rule} from "../resumeLayout";

const file=path.join(CV_DIR,"_resume_layout.json");
export function loadRules():Rule[] {
  return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):[];
}
export function layoutFor(md:string) {
  const layout=buildLayout(md,loadRules());
  if(!layout.template.trim()) throw Error("Enable at least one section in Resume structure.");
  return layout;
}
export function saveRules(rules:Rule[], master:string) {
  if(!Array.isArray(rules)||rules.length>100) throw Error("Invalid layout.");
  const titles=sections(master).map(s=>s.title);
  if(rules.length && (!rules.some(r=>r.visible)||titles.some(t=>!rules.some(r=>r.source===t)) ||
      new Set(rules.map(r=>r.title.trim().toLowerCase())).size!==rules.length))
    throw Error("Keep at least one visible section, use unique names and reload if your Master CV changed.");
  for(const r of rules){
    if(typeof r.visible!=="boolean" || typeof r.source!=="string" || typeof r.note!=="string" || r.note.length>400 ||
      !r.title.trim() || r.title.length>180 || /[\r\n<>#]/.test(r.title) ||
      (r.source && (r.title!==r.source || !titles.includes(r.source))) ||
      (!r.source && (!r.note.trim() || r.count==="source" || r.wording==="original")) ||
      !["source","auto","required","none"].includes(r.bold) ||
      !["rewrite","tailor","original"].includes(r.wording) ||
      !(r.count==="source" || r.count==="flexible" || (Number.isInteger(r.count)&&Number(r.count)>=1&&Number(r.count)<=30)))
      throw Error("Check section names, descriptions and bullet counts (1–30).");
  }
  fs.writeFileSync(file+".tmp",JSON.stringify(rules,null,2),{mode:0o600});
  fs.renameSync(file+".tmp",file);
}
