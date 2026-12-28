// Run from dashboard with node tests/tailoring.cjs. No provider or real CV needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "cv-test-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.CV_HOME = tmp;
fs.symlinkSync(path.resolve(__dirname, ".."), path.join(tmp, "@"));
process.env.NODE_PATH = tmp;
require("node:module").Module._initPaths();
require.extensions[".ts"] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
}).outputText, file);
const { cvFileName, manualTailorPrompt, finishManualCv } = require("../lib/server/tailor");
const { CURRENT_CV_FILE_RE } = require("../lib/server/folders");
const { guessTitle } = require("../lib/server/manual");
const master = "# Jane Doe\n## Experience\n### School | Teacher | 2020-2024\n- Adapted lessons for multilingual students.\n- Designed classroom activities with other teachers and prepared assessment materials for mixed ability groups.\n- Coordinated parent meetings.";
fs.writeFileSync(path.join(tmp,"Master_CV.md"), master);
fs.writeFileSync(path.join(tmp,"CLAUDE.md"), "");
fs.writeFileSync(path.join(tmp,"user_config.json"), '{"full_name":"Jane Doe"}');
for (const title of ["Senior AI Product Manager", "Software Engineer", "Teacher", "מנהל תפעול", "3D Artist"]) {
  const file = cvFileName(title);
  assert.equal(file, "Jane Doe CV " + title + ".md");
  assert(CURRENT_CV_FILE_RE.test(file));
  assert.equal(guessTitle(title + "\nWork with a Product Manager"), title);
  const prompt = manualTailorPrompt({ company: "Demo", title, jobText: "Plan lessons" });
  assert(prompt.includes("Role title: " + title));
  assert(!prompt.includes("reads clearly as a Product Manager"));
  assert(prompt.includes("transferable, incomplete or missing"));
}
assert(!cvFileName("../../Example").includes("/"));
assert(Buffer.byteLength(cvFileName("מ".repeat(300))) < 250);
assert(finishManualCv(master).validation.ok);
assert(!finishManualCv(master + " Improved by 79%.").validation.ok);
assert.throws(() => finishManualCv(master.replace("Teacher", "Director")), /Required structure/);
console.log("PASS: filenames, title inference, prompts, qualitative bullets and factual checks");
const highlights = "## KEY ACHIEVEMENTS\n" + ["Teaching","Planning","Assessment","Mentoring"].map(x => "* **"+x+"** in school").join("\n")+"\n";
const full = master.replace("## Experience", highlights + "## Experience");
fs.writeFileSync(path.join(tmp,"Master_CV.md"), full);
for (const reply of [full, "<cv>"+full+"</cv>", "<cv>"+full, "Here you go:\n"+full, "```markdown\n"+full+"\n```"]) {
  assert(finishManualCv(reply).validation.ok);
  assert.throws(() => finishManualCv(reply.replace(highlights,"")), /Required structure/);
}
for (const bad of [master, full.replace(highlights,"## KEY ACHIEVEMENTS\n"),full.replace("* **Teaching** in school",""),full.replace("**Teaching**","Teaching")]) {
  assert.throws(() => finishManualCv(bad), /Required structure/);
}
console.log("PASS: mandatory four highlighted achievements");
const {structureErrors} = require("../lib/resumeStructure");
const custom = "## Publications\n- Paper A\n- Paper B\n## Profile\nA researcher";
assert.deepEqual(structureErrors(custom, custom), []);
assert(structureErrors(custom, custom.replace("- Paper A","")).length);
assert(structureErrors(custom, custom.replace("A researcher","")).length);
assert.deepEqual(structureErrors(custom,custom.replace("Publications","פרסומים"),true),[]);
assert.deepEqual(structureErrors(master,master),[]);
console.log("PASS: custom sections, unbolded bullets, translation and no achievements");

contactAndDuplicationTests();

function contactAndDuplicationTests(){
  const {validateTailoredCv,normalizeContactLine,achievementDuplicates}=require("../lib/server/cvValidate");
  const {structureErrors}=require("../lib/resumeStructure");
  const contact={phone:"+972-52-3528673",email:"liranzzz@gmail.com",website:"www.liranzehavi.com",linkedin:"https://www.linkedin.com/in/liranzehavi/"};
  const line=Object.values(contact).join(" | ");
  const m="# Liran Zehavi\n**Senior PM**\n"+line+"\n## SUMMARY\nIntro\n## KEY ACHIEVEMENTS\n* **A** one\n* **B** two\n## EXPERIENCE\n### CommBox | PM | 2022 - 2026\n"+Array.from({length:10},(_,i)=>"* Bullet "+i+" about thing "+i).join("\n");
  // (b) corrupted phone: caught by the validator, fixed deterministically by the normalizer
  const bad=m.replace("52-3528673","52-3528678");
  assert(validateTailoredCv(m,bad,{contact}).violations.some(v=>v.startsWith("Contact header")));
  assert(validateTailoredCv(m,m.replace("www.liranzehavi.com","liranzehavi.com"),{contact}).violations.some(v=>/website/.test(v)));
  const fixed=normalizeContactLine(bad,contact);
  assert(fixed.includes(line)&&!fixed.includes("3528678"));
  assert(!validateTailoredCv(m,fixed,{contact}).violations.some(v=>v.startsWith("Contact header")));
  assert.equal(normalizeContactLine("# N\n**H**\n## S\nx",contact),"# N\n**H**\n"+line+"\n## S\nx"); // inserted when missing
  assert.equal(normalizeContactLine(m,contact).split("\n").filter(l=>l.includes("@")).length,1);
  // (c) KEY ACHIEVEMENTS copy-paste duplication
  const dup=["## KEY ACHIEVEMENTS","* **Enterprise RAG:** Owned RAG v2 and multi-LLM architecture, reducing hallucinations by 30%.","## EXPERIENCE","### CommBox | PM | 2022 - 2026","* Owned RAG v2 and multi-LLM architecture, reducing hallucinations by 30% across enterprise customers."].join("\n");
  assert(achievementDuplicates(dup).length===1);
  const same=dup.replace("Owned RAG v2 and multi-LLM architecture, reducing hallucinations by 30%.","Built AI Agent Settings so customers configure agents without support, cutting setup from 10 days to hours.").replace("Owned RAG v2 and multi-LLM architecture, reducing hallucinations by 30% across enterprise customers.","Built AI Agent Settings so customers configure agents without support, cutting setup from 10 days to hours.");
  assert(achievementDuplicates(same).length===1);
  const macro=["## KEY ACHIEVEMENTS","* **Domain ownership:** Established the AI product line from zero across 50+ organizations.","## EXPERIENCE","### CommBox | PM | 2022 - 2026","* Led RAG v2 and the multi-LLM architecture, reducing hallucinations by 30%."].join("\n");
  assert.deepEqual(achievementDuplicates(macro),[]);
  // role bullet range: 10-bullet role must be cut to 6-7, shorter roles may flex 1..n
  assert(structureErrors(m,m).length===1);
  const cut=(n)=>m.split("\n").filter(l=>!/^\* Bullet (\d)/.test(l)||Number(/Bullet (\d)/.exec(l)[1])<n).join("\n");
  assert.deepEqual(structureErrors(m,cut(7)),[]);
  assert.deepEqual(structureErrors(m,cut(6)),[]);
  assert(structureErrors(m,cut(5)).length===1);
  console.log("PASS: contact lock, corrupted phone fix, achievements duplication guard, role bullet range");
}

layoutTests();

function layoutTests(){
  const {saveRules,layoutFor}=require("../lib/server/resumeLayout");
  const {defaultRule,reconcile}=require("../lib/resumeLayout");
  const {validateTailoredCv}=require("../lib/server/cvValidate");
  for(const [section,extra] of [["Sales results","Key accounts"],["Campaigns","Brand partnerships"],["Engineering","Open source"]]){
    const md="## Profile\nIntro\n## "+section+"\n- First\n- Second\n## Other\n- Third";
    const [intro,work,other]=reconcile(md,[]);
    const rules=[{...work,count:1,bold:"none"},intro,{...other,visible:false},{...defaultRule(extra,true),note:"Use documented work only"}];
    saveRules(rules,md);
    const ok="## "+section+"\n- First\n## Profile\nIntro\n## "+extra+"\n- Second";
    assert(validateTailoredCv(md,ok).ok);
    assert(!validateTailoredCv(md,ok.replace("- First","- **First**")).ok);
    assert(!validateTailoredCv(md,ok.replace("- First","- First\n- Second")).ok);
    assert(!validateTailoredCv(md,md).ok);
    assert.throws(()=>saveRules(rules.map(r=>({...r,visible:false})),md));
    saveRules([],md);
    assert.equal(layoutFor(md).template,md);
  }
  console.log("PASS: sales, marketing, engineering layouts, order, hiding, additions, emphasis, count and reset");
}
