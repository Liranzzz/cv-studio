"use client";
import {useEffect,useState} from "react";
import {ArrowDown,ArrowUp,ChevronDown,GripVertical,Plus} from "lucide-react";
import {api,Button} from "./ui";
import {defaultRule,reconcile,sections,type Rule} from "@/lib/resumeLayout";
import {resumeStructure} from "@/lib/resumeStructure";

const url="/api/resume-layout";
const input="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900";
export function ResumeLayout({master,dirty}:{master:string;dirty:boolean}){
  const [saved,setSaved]=useState<Rule[]>();
  const [draft,setDraft]=useState<Rule[]|null>(null);
  const [edit,setEdit]=useState(-1);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{api<{rules:Rule[]}>(url).then(d=>setSaved(d.rules)).catch(e=>setMessage(e.message));},[]);
  const source=sections(master);
  const rows=draft??reconcile(master,saved??[]);
  function change(next:Rule[]){setDraft(next);setMessage("");}
  function update(i:number,patch:Partial<Rule>){change(rows.map((r,j)=>i===j?{...r,...patch}:r));}
  function move(i:number,j:number){
    if(i===j||i<0||j<0||j>=rows.length||i>=rows.length)return;
    const next=[...rows];next.splice(j,0,...next.splice(i,1));change(next);setEdit(-1);
  }
  async function save(){
    setBusy(true);
    try{
      const rules=JSON.stringify(rows)===JSON.stringify(reconcile(master,[]))?[]:rows;
      const data=await api<{rules:Rule[]}>(url,{method:"PUT",json:{rules,master}});
      setSaved(data.rules);setDraft(null);setEdit(-1);setMessage("Saved for future CVs. Your Master CV is unchanged.");
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="mb-5 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">Resume structure</h3>
      <span className="text-xs text-indigo-700">{draft?"Unsaved changes":saved?.length?"Custom layout":"From Master CV"}</span></div>
    <p className="text-xs leading-5 text-slate-600">Choose what appears in future CVs. Drag to reorder or open a section to edit. Hidden sections stay in your Master CV.</p>
    {dirty && <p className="text-amber-800">Save the Master CV first to edit its layout.</p>}
    {!source.length && <p>Use ## headings in your Master CV to define sections.</p>}
    <fieldset disabled={dirty||busy||!saved||!source.length} className="min-w-0 space-y-2">
      {rows.map((r,i)=>{
        const parts=resumeStructure(source.find(s=>s.title===r.source)?.block??"");
        const scope=parts.length>1;
        const summary=r.count==="source"?(scope?"By role / subsection":parts[0]?.count?parts[0].count+" bullets":"Original format"):r.count==="flexible"?"Flexible":r.count+" bullets"+(scope?" each":"");
        return <div key={i} className="rounded-lg border border-slate-200 bg-white" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const id=e.dataTransfer.getData("application/x-cv-section");if(id&&!dirty&&!busy)move(Number(id),i);}}>
          <div className="flex items-center gap-2 p-2">
            <span draggable onDragStart={e=>e.dataTransfer.setData("application/x-cv-section",String(i))} className="cursor-grab text-slate-400"><GripVertical size={16}/></span>
            <input type="checkbox" aria-label={"Include "+r.title} checked={r.visible} onChange={e=>update(i,{visible:e.target.checked})}/>
            <button type="button" aria-expanded={edit===i} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1 py-1 text-left" onClick={()=>setEdit(edit===i?-1:i)}>
              <span className="break-words text-xs font-semibold">{r.title||"New section"}</span>
              <span className="text-xs text-slate-500">{r.visible?summary:"Hidden"}</span>
            </button>
            <button type="button" title={"Move up "+r.title} disabled={!i} className="disabled:opacity-25" onClick={()=>move(i,i-1)}><ArrowUp size={15}/></button>
            <button type="button" title={"Move down "+r.title} disabled={i===rows.length-1} className="disabled:opacity-25" onClick={()=>move(i,i+1)}><ArrowDown size={15}/></button>
            <button type="button" aria-label={"Edit "+r.title} onClick={()=>setEdit(edit===i?-1:i)}><ChevronDown size={16} className={edit===i?"rotate-180":""}/></button>
          </div>
          {edit===i&&<div className="space-y-3 border-t border-slate-100 p-3 text-xs">
            {!r.source&&<label className="block">Section name<input className={input} value={r.title} placeholder="Selected campaigns" onChange={e=>update(i,{title:e.target.value})}/></label>}
            <label className="block">What should this section cover? {r.source?"(optional)":"(required)"}
              <textarea className={input} dir="auto" maxLength={400} value={r.note} placeholder="Highlight campaigns with verified conversion results." onChange={e=>update(i,{note:e.target.value})}/>
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label>Bullets {scope?"per subsection":""}
                <select className={input} value={typeof r.count==="number"?"fixed":r.count} disabled={r.wording==="original"} onChange={e=>update(i,{count:e.target.value==="fixed"?3:e.target.value as Rule["count"]})}>
                  {r.source&&<option value="source">From Master CV</option>}<option value="flexible">Flexible</option><option value="fixed">Fixed count</option>
                </select>
                {typeof r.count==="number"&&<input aria-label="Bullet count" className={input} type="number" min="1" max="30" value={r.count||""} onChange={e=>update(i,{count:Number(e.target.value)})}/>}
              </label>
              <label>Wording<select className={input} value={r.wording} onChange={e=>update(i,{wording:e.target.value as Rule["wording"],...(e.target.value==="original"?{count:"source" as const}:{})})}>
                {r.source&&<option value="original">Keep original</option>}<option value="rewrite">Rephrase</option><option value="tailor">Tailor to job</option>
              </select></label>
              <label>Bold highlights<select className={input} value={r.bold} onChange={e=>update(i,{bold:e.target.value as Rule["bold"]})}>
                {r.source&&<option value="source">From Master CV</option>}<option value="auto">Automatic</option><option value="required">Every bullet</option><option value="none">None</option>
              </select></label>
            </div>
            {scope&&<p>Counts apply separately to each role or subsection. Current counts: {parts.slice(1).map(s=>s.count).join(", ")}.</p>}
            {!r.source&&<button type="button" className="text-rose-700" onClick={()=>{change(rows.filter((_,j)=>i!==j));setEdit(-1);}}>Remove section</button>}
          </div>}
        </div>;
      })}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" variant="ghost" onClick={()=>{change([...rows,defaultRule("",true)]);setEdit(rows.length);}}><Plus size={14}/> Add section</Button>
        <Button size="sm" variant="ghost" onClick={()=>{change(reconcile(master,[]));setEdit(-1);}}>Reset to Master CV</Button>
        {draft&&<Button variant="ghost" size="sm" onClick={()=>{setDraft(null);setEdit(-1);setMessage("");}}>Cancel</Button>}
        <Button size="sm" disabled={!draft||busy} onClick={save}>Save layout</Button>
      </div>
    </fieldset>
    {message&&<p role="status">{message}</p>}
  </div>;
}
