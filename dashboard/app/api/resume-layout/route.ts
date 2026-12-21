import fs from "node:fs";
import {loadRules,saveRules} from "@/lib/server/resumeLayout";
import {MASTER_CV_PATH} from "@/lib/server/settings";

export async function GET(){return Response.json({rules:loadRules()});}
export async function PUT(req:Request){
  try{
    const {rules,master}=await req.json();
    const current=fs.readFileSync(MASTER_CV_PATH,"utf8");
    if(current.trim()!==master.trim()) throw Error("Save or reload your Master CV before saving the layout.");
    saveRules(rules,current);
    return GET();
  }catch(e){return Response.json({error:(e as Error).message},{status:400});}
}
