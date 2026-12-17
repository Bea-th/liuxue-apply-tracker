const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const script=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
function harness(fetchImpl,extra={},testSetup=''){
 const nodes=new Map();const node=selector=>{if(!nodes.has(selector))nodes.set(selector,{textContent:'',innerHTML:'',addEventListener(){}});return nodes.get(selector)};
 const context=vm.createContext({document:{querySelector:node,addEventListener(){}},window:{addEventListener(){}},setTimeout(){return 1},clearTimeout(){},fetch:fetchImpl||asyncSuccess,console,URL,...extra});
 const expose='globalThis.api={statusId,counts,schoolStatus,applicationItems,scopeCountries,visibleCountries,visibleSchools,visiblePrograms,renderSummary,renderStatusBar,openingLabel,flushSave,save,load,normalizeData,validateData,applyLiveSortOrder,exportData,noteKey,noteDataset,noteTarget,schoolApplyNote,linkUrl,schoolLinks,programFoldCard,keepProgramContext,get state(){return state},setReady(){dataReady=true;dataRevision="test"},get pending(){return _savePending},get inFlight(){return _saveInFlight}};';
 vm.runInContext(script.replace('load().then(ok=>{if(ok)render()});',testSetup+expose+'globalThis.api.syncExternalChanges=syncExternalChanges;'),context);return {api:context.api,node,context};
}
const asyncSuccess=async()=>({ok:true,headers:{get:()=> 'test'},json:async()=>({ok:true})});
const sample=()=>[{id:'a',name:'A',code:'AA',region:'X',schools:[{id:'empty',nameZh:'空学校',nameEn:'Empty',website:'',note:'',status:'admitted',programs:[]},{id:'one',nameZh:'学校一',nameEn:'One',website:'',note:'共同要求',status:'waiting',programs:[{id:'p1',name:'First',status:'waiting'},{id:'p2',name:'Second',status:'admitted'},{id:'p3',name:'Third',status:'withdrawn'}]}]},{id:'b',name:'B',code:'BB',region:'X',schools:[{id:'two',nameZh:'学校二',nameEn:'Two',website:'',note:'',status:'undetermined',programs:[{id:'p4',name:'Fourth',status:'rejected'}]}]}];

// Representative saved records, entirely synthetic (no test reads private user notes).
function archiveSample(){
 const countries=sample(),school=countries[0].schools[1];
 school.noteHtml='<p>共同要求</p>';school.noteImages=[];school.highlight='amber';
 school.programs[0]={...school.programs[0],openDate:'2026-08-01',appFee:'75',otherLegacyField:'keep',note:'Course note',noteHtml:'<p>Course note</p>'};
 school.howToApply={note:'Steps',noteHtml:'<p>Steps</p>',noteImages:[]};
 school.linkLists=[{id:'link-one',label:'申请入口',url:'https://example.test/apply',legacyExtra:'keep'},
                  {id:'link-two',label:'奖学金',url:'https://example.test/funding?q=1&b=2',highlight:'mint'}];
 countries[1].schools[0].linkLists=[{id:'link-foreign',label:'另一所学校',url:'https://example.org/other'}];
 return countries;
}

test('focus and visibility share one conditional read; 304 preserves current objects',async()=>{
 let calls=0,release,options;
 const {api}=harness((url,opts)=>{calls++;options=opts;return new Promise(resolve=>release=resolve)});
 api.state.countries=sample();api.setReady();const original=api.state.countries;
 const first=api.syncExternalChanges();await api.syncExternalChanges();assert.equal(calls,1);
 assert.equal(options.headers['If-None-Match'],'test');
 release({status:304,ok:false,json(){throw Error('304 must not parse JSON')}});await first;
 assert.equal(api.state.countries,original);
 const next=api.syncExternalChanges();assert.equal(calls,2);release({status:304});await next;
});

test('a late cross-window read cannot replace local changes already saved',async()=>{
 let releaseRead,parsing;const parsed=new Promise(resolve=>parsing=resolve);
 const {api,context}=harness(async(url,options)=>options.method==='PUT'?{ok:true,headers:{get:()=> 'new-local-revision'},json:async()=>({ok:true})}:{ok:true,status:200,headers:{get:()=> 'remote-revision'},json(){parsing();return new Promise(resolve=>releaseRead=resolve)}},{},'render=()=>{globalThis.renderCalls=(globalThis.renderCalls||0)+1};');
 api.state.countries=sample();api.setReady();const reading=api.syncExternalChanges();await parsed;
 api.state.countries[0].name='Saved locally';api.save();await api.flushSave();assert.equal(api.pending,false);
 releaseRead({countries:sample()});await reading;
 assert.equal(api.state.countries[0].name,'Saved locally');assert.equal(context.renderCalls,undefined);
});

test('changed remote data refreshes once; missing data and failed reads keep the current page',async()=>{
 const remote=sample();remote.forEach(c=>c.schools.forEach(s=>s.note=''));remote[0].name='Updated in another window';
 let response={ok:true,status:200,headers:{get:()=> 'remote-v2'},json:async()=>({countries:remote})};
 const {api,context}=harness(async()=>response,{},'render=()=>{globalThis.renderCalls=(globalThis.renderCalls||0)+1};toast=()=>{};');
 api.state.countries=sample();api.setReady();await api.syncExternalChanges();assert.equal(api.state.countries[0].name,remote[0].name);assert.equal(context.renderCalls,1);
 const current=api.state.countries;
 response={ok:true,status:200,headers:{get:()=> 'empty'},json:async()=>null};await api.syncExternalChanges();assert.equal(api.state.countries,current);
 response={ok:false,status:500};await api.syncExternalChanges();assert.equal(api.state.countries,current);assert.equal(context.renderCalls,1);
});
test('only projects count; legacy waiting joins submitted without erasure',()=>{
 const {api}=harness();api.state.countries=sample();assert.equal(api.applicationItems().length,4);
 assert.deepEqual(JSON.parse(JSON.stringify(api.counts())),{undetermined:1,submitted:1,admitted:1,rejected:1});assert.equal(api.state.countries[0].schools[1].programs[0].status,'waiting');
});
test('country statistics count the independent school status, including schools without programs',()=>{
 const {api,node}=harness();api.state.countries=sample();api.state.screen='country';api.state.countryId='a';api.renderSummary();api.renderStatusBar();
 assert.equal(api.scopeCountries().length,1);assert.match(node('#summary').innerHTML,/>2<small>所<\/small><\/strong><span>已申请学校/);assert.match(node('#summary').innerHTML,/>2<small>个<\/small><\/strong><span>已申请专业/);assert.equal(node('#progressScope').textContent,'A · 按专业统计');
});

test('legacy school results initialize independent school statuses without saving on read',async()=>{
 const records=archiveSample(),[empty,one]=records[0].schools,other=records[1].schools[0];
 one.status='undetermined';other.applicationStatus='undetermined';
 const originalJSON=JSON.stringify(records),calls=[];
 const {api}=harness(async(url,options)=>{calls.push(options.method||'GET');return {ok:true,headers:{get:()=> '"initial"'},json:async()=>({version:3,countries:JSON.parse(originalJSON)})}});
 assert.equal(await api.load(),true);
 const loaded=api.state.countries,schools=loaded.flatMap(c=>c.schools);
 assert.deepEqual(Array.from(schools,s=>api.schoolStatus(s)),['admitted','admitted','undetermined']);
 assert.deepEqual(Array.from(schools,s=>s.status),[empty.status,one.status,other.status]);
 assert.deepEqual(calls,['GET']);assert.equal(api.pending,false);
 // Changing programs later cannot reverse an independent school decision.
 schools[1].programs.forEach(p=>p.status='rejected');
 schools[0].programs.push({id:'new-one',name:'One',status:'undetermined'});
 assert.equal(api.schoolStatus(schools[1]),'admitted');assert.equal(api.schoolStatus(schools[0]),'admitted');
 schools[1].applicationStatus='submitted';
 assert.ok(schools[1].programs.every(p=>p.status==='rejected'));
 api.normalizeData();assert.equal(api.schoolStatus(schools[1]),'submitted');assert.equal(schools[1].status,'undetermined');
});

test('first school status honors archived school decisions and mixed program outcomes',()=>{
 const {api}=harness();
 const cases=[
   ['waiting',['admitted'],'submitted'], ['rejected',['admitted'],'rejected'],
   ['undetermined',['rejected','waiting'],'submitted'], ['undetermined',['withdrawn','rejected'],'rejected'],
   ['undetermined',[],'undetermined'], ['preparing',['admitted','submitted'],'admitted']
 ];
 for(const [status,items,expected] of cases){
   const school={status,programs:items.map(status=>({status}))},before=JSON.stringify(school);
   assert.equal(api.schoolStatus(school),expected);assert.equal(JSON.stringify(school),before);
 }
});

test('drilldown filtering selects the same project at all levels',()=>{
 const {api}=harness();api.state.countries=sample();api.state.status='submitted';api.state.statusScope='program';assert.equal(api.visibleCountries().length,1);assert.equal(api.visibleSchools(api.state.countries[0]).length,1);assert.equal(api.visiblePrograms(api.state.countries[0].schools[1])[0].id,'p1');
});
test('search plus status must match one project, not two different siblings',()=>{
 const {api}=harness();api.state.countries=sample();api.state.status='submitted';api.state.query='Second';assert.equal(api.visibleCountries().length,0);api.state.query='共同要求';assert.equal(api.visiblePrograms(api.state.countries[0].schools[1]).length,1);
});
test('normalization preserves every original data field and order',()=>{
 const {api}=harness();const original=archiveSample();
 api.validateData({countries:original});api.state.countries=JSON.parse(JSON.stringify(original));api.normalizeData();
 original.forEach((c,i)=>c.schools.forEach((s,j)=>{const a=api.state.countries[i].schools[j];for(const k of Object.keys(s).filter(k=>k!=='programs'))assert.deepEqual(a[k],s[k]);s.programs.forEach((p,n)=>Object.keys(p).forEach(k=>assert.deepEqual(a.programs[n][k],p[k])))}));
});
test('invalid and duplicate imported IDs are rejected before replacement',()=>{
 const {api}=harness();assert.throws(()=>api.validateData({countries:[null]}));const data={countries:sample()};data.countries[1].id='a';assert.throws(()=>api.validateData(data));assert.throws(()=>api.validateData({countries:[{id:'x" onclick="bad',name:'X',schools:[]}]}));
});
test('filtered drag ordering preserves hidden positions and object data',()=>{
 const {api}=harness();api.state.countries=sample();const programs=api.state.countries[0].schools[1].programs;
 assert.equal(api.applyLiveSortOrder({type:'program',country:'a',school:'one',originalOrder:['p1','p3']},['p3','p1']),true);assert.deepEqual(programs.map(p=>p.id),['p3','p2','p1']);assert.equal(programs[0].status,'withdrawn');
});
test('HTTP errors keep retryable unsaved changes',async()=>{
 const {api,node}=harness(async()=>({ok:false,status:500}));api.setReady();api.save();await api.flushSave();assert.equal(api.pending,true);assert.equal(api.inFlight,false);assert.match(node('#saveState').innerHTML,/保存失败/);
});
test('conflicts never show saved and never discard current edits',async()=>{
 const {api,node}=harness(async()=>({ok:false,status:409}));api.setReady();api.save();await api.flushSave();assert.equal(api.pending,true);assert.match(node('#saveState').innerHTML,/另一窗口已更新/);
});
test('saves serialize and later edits remain queued behind an in-flight save',async()=>{
 const requests=[];let release;const {api}=harness((url,opts)=>{
  requests.push(JSON.parse(opts.body));
  return new Promise(resolve=>{release=()=>resolve({ok:true,headers:{get:()=> 'test'},json:async()=>({ok:true})})});
 });
 api.setReady();api.state.countries=sample();api.save();const first=api.flushSave();api.state.countries[0].name='Changed';api.save();await api.flushSave();assert.equal(requests.length,1);release();await first;assert.equal(api.pending,true);const second=api.flushSave();assert.equal(requests[1].countries[0].name,'Changed');release();await second;assert.equal(api.pending,false);
});
test('a fresh install writes an empty board without preset schools or login records',async()=>{
 let saved;
 const {api,context}=harness(async(url,options)=>{
  if(options.method==='PUT'){saved=JSON.parse(options.body);return asyncSuccess()}
  return {ok:true,headers:{get:()=> '"empty"'},json:async()=>null};
 },{},'globalThis.blankBoard=homeBoard;');
 assert.equal(await api.load(),true);
 assert.match(context.blankBoard(),/添加国家/);
 await api.flushSave();
 assert.deepEqual(saved.countries,[]);
 assert.equal(Object.hasOwn(saved,'accounts'),false);
 assert.equal(saved.screen,'home');
});

test('failed reads never initialize defaults or issue writes',async()=>{
 let calls=0;const {api,node}=harness(async()=>{calls++;return {ok:false,status:500}});assert.equal(await api.load(),false);api.save();await api.flushSave();assert.equal(calls,1);assert.match(node('#saveState').textContent,/未覆盖/);
});
test('opening time is independent of application outcome',()=>{
 const {api}=harness();assert.match(api.openingLabel({status:'admitted',openDate:'2099-01-01'}),/尚未开放/);assert.match(api.openingLabel({status:'undetermined',openDate:'2000-01-01'}),/已到开放日期/);assert.equal(api.openingLabel({openDate:''}),'开放时间待填写');
});
test('JSON export preserves all school and program data for reimport',async()=>{
 let blob,clicked=false;const anchor={click(){clicked=true},remove(){}};
 class TestURL extends URL{static createObjectURL(value){blob=value;return 'blob:test'}static revokeObjectURL(){}}
 const {api}=harness(null,{Blob,URL:TestURL,document:{querySelector(){return {addEventListener(){}}},addEventListener(){},createElement(){return anchor},body:{appendChild(){}}}});
 const countries=archiveSample();
 countries[0].schools[0].howToApply={note:'自由记录',noteHtml:'<p>自由记录 <a href="https://example.test/apply">申请入口</a></p><figure class="rich-note-image" data-width="50%"><img src="data:image/png;base64,aW1hZ2U="></figure>',noteImages:[]};
 countries[0].schools[0].linkLists=[{id:'link-export',label:'时间线与要求',url:'https://example.test/timeline?year=2027&round=1'}];
 countries[0].schools[1].programs[0].recommenders=[{id:'teacher-a',name:'第一位老师',submitted:true},{id:'teacher-b',name:'第二位老师',submitted:false}];
 api.state.countries=countries;api.exportData();assert.equal(clicked,true);assert.match(anchor.download,/\.json$/);
 const exported=JSON.parse(await blob.text());assert.equal(exported.version,3);api.validateData(exported);assert.deepEqual(exported.countries,countries);
});
test('how to apply is created only on editing and never aliases school/program notes',()=>{
 const {api}=harness();api.state.countries=sample();const school=api.state.countries[0].schools[1],before=JSON.stringify(api.state.countries);
 assert.equal(api.schoolApplyNote(school).noteHtml,'');assert.equal(JSON.stringify(api.state.countries),before);
 const data=api.noteDataset({country:'a',school:'one',noteKind:'apply'}),apply=api.noteTarget(data);
 apply.note='学校一流程';apply.noteHtml='<p>学校一流程</p>';
 assert.equal(school.howToApply,apply);assert.equal(school.note,'共同要求');assert.equal(api.state.countries[1].schools[0].howToApply,undefined);
 assert.equal(api.noteTarget({country:'a',school:'one'}),school);assert.equal(api.noteTarget({country:'a',school:'one',program:'p1'}),school.programs[0]);
 const keys=[data,{country:'a',school:'one'},{country:'a',school:'one',program:'apply'},{country:'b',school:'two',noteKind:'apply'}].map(api.noteKey);assert.equal(new Set(keys).size,4);
});
test('how to apply persists in ordinary saves independently for each school',async()=>{
 let written;const {api}=harness(async(url,options)=>{written=JSON.parse(options.body);return asyncSuccess()});api.setReady();api.state.countries=sample();
 api.noteTarget({country:'a',school:'one',noteKind:'apply'}).note='学校一申请流程';api.noteTarget({country:'b',school:'two',noteKind:'apply'}).note='学校二所需材料';
 api.save();await api.flushSave();assert.equal(written.countries[0].schools[1].howToApply.note,'学校一申请流程');assert.equal(written.countries[1].schools[0].howToApply.note,'学校二所需材料');assert.equal(written.countries[0].schools[1].note,'共同要求');
});
test('legacy backups remain valid without creating how to apply content',()=>{
 const {api}=harness();api.state.countries=archiveSample();
 for(const c of api.state.countries)for(const s of c.schools)delete s.howToApply;
 api.validateData({countries:api.state.countries});api.normalizeData();assert.equal(api.state.countries.some(c=>c.schools.some(s=>'howToApply' in s)),false);
});
test('invalid how to apply imports are rejected before data replacement',()=>{
 const {api}=harness();for(const invalid of [null,[],42,'text',{note:[]},{noteHtml:{}},{noteImages:'bad'}]){const countries=sample();countries[0].schools[0].howToApply=invalid;assert.throws(()=>api.validateData({countries}))}
 const countries=sample();countries[0].schools[0].howToApply={note:'自由内容',noteHtml:'<p>自由内容</p>',noteImages:[]};assert.doesNotThrow(()=>api.validateData({countries}));
});

test('Link Lists normalize web addresses and reject non-web protocols',()=>{
 const {api}=harness();assert.equal(api.linkUrl(' example.test/timeline '),'https://example.test/timeline');
 assert.equal(api.linkUrl('https://example.test/?a=1&b=2'),'https://example.test/?a=1&b=2');
 for(const invalid of ['','javascript:alert(1)','data:text/html,test','file:///c:/test','mailto:test@example.test','https://','not a link'])assert.equal(api.linkUrl(invalid),'',invalid);
});
test('Link Lists are optional, isolated by school, safely rendered, and saved',async()=>{
 let written;const {api}=harness(async(url,options)=>{written=JSON.parse(options.body);return asyncSuccess()});api.setReady();api.state.countries=sample();
 const c=api.state.countries[0],s=c.schools[1],before=JSON.stringify(s);api.schoolLinks(c,s);assert.equal(JSON.stringify(s),before);
 s.linkLists=[{id:'link-qa',label:'<img src=x onerror=bad> 时间线',url:'https://example.test/?a=1&b=2'}];
 const html=api.schoolLinks(c,s);assert.match(html,/&lt;img src=x onerror=bad&gt;/);assert.doesNotMatch(html,/<img/);assert.match(html,/rel="noopener noreferrer"/);
 api.save();await api.flushSave();assert.deepEqual(written.countries[0].schools[1].linkLists,s.linkLists);assert.equal(written.countries[1].schools[0].linkLists,undefined);
});
test('a changed, duplicate or foreign sort ID cannot partially overwrite a school list',()=>{
 const {api}=harness();api.state.countries=archiveSample();
 const school=api.state.countries[0].schools[1],other=api.state.countries[1].schools[0];
 for(const [type,field] of [['program','programs'],['link','linkLists']]){
  const records=school[field].slice(),ids=records.slice(0,2).map(item=>item.id),missing='missing-id';
  const foreign=(type==='link'?other.linkLists:other.programs)[0].id;
  for(const [originalOrder,order] of [[ids,[ids[1],ids[1]]],[[ids[0],missing],[missing,ids[0]]],[ids,[foreign,ids[0]]],[ids,[ids[1]]],[ids,ids]]){
   const before=JSON.stringify(api.state.countries);
   assert.equal(api.applyLiveSortOrder({type,country:'a',school:'one',originalOrder},order),false);
   assert.equal(JSON.stringify(api.state.countries),before,'a rejected drop must not change user records');
   assert.ok(records.every((item,index)=>school[field][index]===item));
  }
 }
});

test('reordering links preserves identity and persists only the chosen school’s new order',async()=>{
 let written;const {api}=harness(async(url,opts)=>{written=JSON.parse(opts.body);return asyncSuccess()});
 api.setReady();api.state.countries=archiveSample();const school=api.state.countries[0].schools[1];
 const original=structuredClone(api.state.countries),records=school.linkLists.slice(),ids=records.map(item=>item.id);
 assert.equal(api.applyLiveSortOrder({type:'link',country:'a',school:'one',originalOrder:ids},[...ids].reverse()),true);
 assert.equal(school.linkLists[0],records[1]);assert.equal(school.linkLists[1],records[0]);
 api.save();await api.flushSave();original[0].schools[1].linkLists.reverse();
 assert.deepEqual(written.countries,original);api.validateData(written);
 const reader=harness(async()=>({ok:true,headers:{get:()=> 'saved-revision'},json:async()=>structuredClone(written)}));
 assert.equal(await reader.api.load(),true);
 assert.deepEqual(reader.api.state.countries[0].schools[1].linkLists,original[0].schools[1].linkLists);
 assert.deepEqual(reader.api.state.countries[1].schools[0].linkLists,original[1].schools[0].linkLists);
 assert.equal(Object.hasOwn(reader.api.state.countries[0].schools[0],'linkLists'),false);
});

test('cycling a link highlight changes only that link, saves each colour, and returns to no colour',async()=>{
 const clicks=[],writes=[],node={addEventListener(){}};
 const document={querySelector:()=>node,querySelectorAll:()=>[],addEventListener(type,fn){if(type==='click')clicks.push(fn)}};
 const {api}=harness(async(url,opts)=>{writes.push(JSON.parse(opts.body));return asyncSuccess()},{document},'render=()=>{};renderDrawer=()=>{};toast=()=>{};');
 api.setReady();api.state.countries=archiveSample();
 const expected=structuredClone(api.state.countries),target=expected[0].schools[1].linkLists[0];
 const button={dataset:{action:'cycle-link-highlight',country:'a',school:'one',linkId:target.id},closest(sel){return sel==='[data-action]'?this:null}};
 for(const color of ['amber','mint','sky','rose',null]){
  if(color)target.highlight=color;else delete target.highlight;
  for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
  assert.equal(api.pending,true,'highlight is queued for the same save pipeline as other edits');
  await api.flushSave();assert.deepEqual(writes.at(-1).countries,expected);
 }
 assert.equal(writes.length,5);
 button.dataset.linkId='link-foreign';for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
 assert.equal(api.pending,false);assert.deepEqual(api.state.countries,expected);
});
test('malformed Link Lists imports are rejected before replacing data',()=>{
 const {api}=harness();for(const invalid of [null,{},'bad',[null],[{id:'bad',label:'x',url:'javascript:alert(1)'}],[{id:'a',label:'duplicate',url:'https://example.test'}],[{id:'x',label:'',url:'https://example.test'}]]){const countries=sample();countries[0].schools[0].linkLists=invalid;assert.throws(()=>api.validateData({countries}))}
 const countries=sample();countries[0].schools[0].linkLists=[{id:'link-okay',label:'要求',url:'https://example.test'}];assert.doesNotThrow(()=>api.validateData({countries}));
});
test('program rows link to the sidebar without rendering inline details or opening dates',()=>{
 const {api}=harness();api.state.countries=sample();const c=api.state.countries[0],s=c.schools[1],p=s.programs[0];p.openDate='2026-09-01';p.link='https://example.test/course';
 api.state.programDrawer={countryId:c.id,schoolId:s.id,programId:p.id};const html=api.programFoldCard(c,s,p);
 assert.match(html,/aria-controls="programDrawer"/);assert.match(html,/aria-expanded="true"/);assert.match(html,/program-quick-link/);assert.doesNotMatch(html,/program-fold-body|2026-09-01|data-field=/);assert.equal(p.openDate,'2026-09-01');
 api.keepProgramContext(c.id,s.id);assert.equal(api.state.programDrawer.programId,p.id);api.keepProgramContext('b','two');assert.equal(api.state.programDrawer,null);
});

test('interaction: switching programs keeps the existing list and right panel context',()=>{
 const {api,node,context}=harness(null,{},`
  globalThis.calls={full:0,school:0,program:0,restored:0};
  captureEditors=()=>[];restoreEditors=()=>calls.restored++;
  render=()=>calls.full++;renderDrawer=()=>{calls.school++;$('#drawer').scrollTop=0};
  renderProgramDrawer=()=>calls.program++;revealPanel=()=>{};
  globalThis.toggleForTest=toggleProgramDrawer;
 `);
 api.state.countries=sample();api.state.expandedSchoolId='one';api.state.query='First';api.state.status='submitted';
 api.state.drawer={countryId:'a',schoolId:'one',section:'apply'};node('#drawer').scrollTop=173;
 context.toggleForTest('a','one','p1');
 assert.equal(context.calls.full,0);assert.equal(context.calls.program,1);assert.equal(context.calls.school,1);
 assert.equal(api.state.programDrawer.programId,'p1');assert.equal(api.state.drawer.section,'apply');assert.equal(node('#drawer').scrollTop,173);
 context.toggleForTest('a','one','p2');assert.equal(api.state.programDrawer.programId,'p2');assert.equal(context.calls.full,0);
 context.toggleForTest('a','one','p2');assert.equal(api.state.programDrawer,null);assert.equal(context.calls.full,0);
 assert.equal(api.state.query,'First');assert.equal(api.state.status,'submitted');assert.equal(context.calls.restored,3);
 const callsBefore=JSON.stringify(context.calls);context.toggleForTest('a','one','missing');assert.equal(JSON.stringify(context.calls),callsBefore);
 context.toggleForTest('b','two','p4');assert.equal(context.calls.full,1);assert.equal(api.state.expandedSchoolId,'two');
 assert.equal(api.state.drawer.schoolId,'two');assert.equal(api.state.drawer.section,'apply');assert.equal(api.state.programDrawer.programId,'p4');
});

test('interaction: keyboard moves from a program title or link row keep focus, selection and hidden records',()=>{
 for(const type of ['program','link']){
  const {api,context}=harness(null,{},'globalThis.moves=0;save=()=>moves++;toast=()=>{};globalThis.keyboardMove=moveSortByKeyboard;globalThis.setKeyboardDrag=value=>{dragSort=value};');
  api.state.countries=archiveSample();api.state.query='filtered';api.state.programDrawer={countryId:'a',schoolId:'one',programId:'p1'};
  const school=api.state.countries[0].schools[1],selected=api.state.programDrawer;
  const items=type==='program'?school.programs:school.linkLists;
  if(type==='link')items.splice(1,0,{id:'link-hidden',label:'Hidden',url:'https://example.test/hidden'});
  const records=items.slice(),[one,hidden,three]=records,container={children:[]};
  const makeRow=id=>({
   dataset:{dragSort:type,country:'a',school:'one',[type==='link'?'linkId':'program']:id},parentElement:container,
   matches:selector=>selector==='[data-drag-sort]'||selector==='[data-drag-sort="'+type+'"]'||selector===(type==='program'?'.program-fold':'.school-link-item'),
   before(other){container.children.splice(container.children.indexOf(other),1);container.children.splice(container.children.indexOf(this),0,other)},
   after(other){container.children.splice(container.children.indexOf(other),1);container.children.splice(container.children.indexOf(this)+1,0,other)}
  });
  const first=makeRow(one.id),third=makeRow(three.id);container.children=[first,third];let focusCalls=0;
  const control={closest:selector=>third.matches(selector)?third:null,focus(options){assert.equal(options.preventScroll,true);focusCalls++}};
  context.keyboardMove(control,-1);
  assert.deepEqual(items,[three,hidden,one]);assert.equal(items[1],hidden);assert.deepEqual(container.children,[third,first]);
  assert.equal(api.state.programDrawer,selected);assert.equal(api.state.query,'filtered');assert.equal(context.moves,1);assert.equal(focusCalls,1);
  context.keyboardMove(control,-1);assert.equal(context.moves,1);assert.equal(focusCalls,1);
  context.keyboardMove(control,1);assert.deepEqual(items,records);assert.equal(context.moves,2);
  context.setKeyboardDrag({dragging:true,pointerId:17});context.keyboardMove(control,-1);assert.deepEqual(items,records);assert.equal(context.moves,2);
  context.setKeyboardDrag({dragging:false,pointerId:17});context.keyboardMove(control,-1);assert.equal(context.moves,2);
  context.setKeyboardDrag(null);context.keyboardMove(control,-1);assert.equal(context.moves,3);assert.equal(focusCalls,3);
 }
});

test('interaction: lost capture restores the original slot exactly once without rebuilding the page',()=>{
 const listeners=new Map(),node={addEventListener(){}};
 const document={querySelector:()=>node,addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn)},body:{classList:{remove(){}}}};
 const {context}=harness(null,{document},'globalThis.cleanupRenders=0;render=()=>cleanupRenders++;globalThis.dragForTest={set(value){dragSort=value},get(){return dragSort}};');
 let releaseCalls=0,replacements=0,removed=0;
 const container={isConnected:true};
 const lost=target=>{for(const fn of listeners.get('lostpointercapture'))fn({target,pointerId:77})};
 const source={isConnected:true,releasePointerCapture(){releaseCalls++;assert.equal(context.dragForTest.get(),null);lost(this)},classList:{remove(){}},removeAttribute(){}};
 const active={type:'program',dragging:true,pointerId:77,container,source,sourceStyle:null,
  placeholder:{parentElement:container,remove(){removed++}},
  origin:{parentNode:container,replaceWith(value){assert.equal(value,source);replacements++},remove(){removed++}}};
 context.dragForTest.set(active);lost({});assert.equal(context.dragForTest.get(),active,'capture transfer from a child is expected');
 lost(source);assert.equal(releaseCalls,1);assert.equal(replacements,1);assert.equal(removed,2);assert.equal(context.dragForTest.get(),null);
 assert.equal(context.cleanupRenders,0);
 context.dragForTest.set({dragging:false,pointerId:78});
 for(const fn of listeners.get('pointermove'))fn({pointerId:78,pointerType:'mouse',buttons:0});
 assert.equal(context.dragForTest.get(),null);assert.equal(context.cleanupRenders,0);
});

test('interaction: short taps open at once; motion, cancellation and focus loss clear a pending long press',async()=>{
 const handlers=new Map(),timers=new Map(),node={addEventListener(){}};let now=0,id=0;
 const on=(type,fn,capture)=>{const list=handlers.get(type)||[];list.push({fn,capture:capture===true});handlers.set(type,list)};
 const document={querySelector:()=>node,querySelectorAll:()=>[],addEventListener:on,removeEventListener(type,fn){handlers.set(type,(handlers.get(type)||[]).filter(h=>h.fn!==fn))}};
 const window={scrollX:0,scrollY:0,addEventListener:(type,fn)=>on('window:'+type,fn)};
 const {context}=harness(null,{document,window,setTimeout(fn,ms){const key=++id;timers.set(key,{fn,at:now+ms});return key},clearTimeout:key=>timers.delete(key)},`
  globalThis.opened=[];toggleProgramDrawer=(c,s,p)=>opened.push(p);
  // Isolate gesture recognition; live dragging/actual drop is exercised in the browser.
  globalThis.started=[];beginLiveSort=()=>{started.push(dragSort.program);return false};
 `);
 const tick=ms=>{now+=ms;for(const [key,timer] of [...timers])if(timer.at<=now){timers.delete(key);timer.fn()}};
 const container={children:[]};
 const row=id=>({dataset:{dragSort:'program',country:'a',school:'one',program:id},parentElement:container,isConnected:true,
  matches:s=>s==='[data-drag-sort="program"]',closest(s){return s==='[data-drag-sort]'||s==='.program-fold'?this:null}});
 const one=row('p1'),two=row('p2');container.children=[one,two];
 const emit=async(type,target,fields={})=>{
  let stopped=false;
  const e={target,isPrimary:true,button:type==='pointermove'?-1:0,buttons:type==='pointerup'?0:1,pointerType:'mouse',pointerId:1,clientX:50,clientY:50,detail:1,
    defaultPrevented:false,preventDefault(){this.defaultPrevented=true},stopPropagation(){},stopImmediatePropagation(){stopped=true},...fields};
  for(const {fn} of [...(handlers.get(type)||[])].sort((x,y)=>Number(y.capture)-Number(x.capture))){if(stopped)break;await fn(e)}
  return e;
 };
 const tap=async r=>{await emit('pointerdown',r);tick(10);await emit('pointerup',r);await emit('click',r)};
 await tap(one);assert.deepEqual(Array.from(context.opened),['p1']);
 tick(400);assert.equal(context.started.length,0);
 for(const [event,fields] of [['pointermove',{clientX:68}],['pointercancel',{}],['window:blur',{}],['scroll',{}]]){
  await emit('pointerdown',two);tick(100);if(event==='scroll')window.scrollY+=30;await emit(event,two,fields);tick(400);
  await emit('pointerup',two);await emit('click',two);assert.equal(context.started.length,0);assert.equal(context.opened.length,1);
 }
 await tap(two);assert.deepEqual(Array.from(context.opened),['p1','p2'],'cancelled drag must not swallow the next real tap');
 await emit('pointerdown',one);tick(200);await emit('scroll',one);tick(149);assert.equal(context.started.length,0);
 tick(1);assert.deepEqual(Array.from(context.started),['p1'],'a delayed scroll event with no movement does not cancel the hold');
 await emit('pointerup',one);await emit('click',one,{detail:0});assert.equal(context.opened.length,3,'keyboard activation still works while a pointer click is suppressed');
 await emit('click',one);assert.equal(context.opened.length,3);
 const button={closest:s=>s==='[data-drag-sort]'?one:s==='button'?button:null,matches:()=>false};
 await emit('pointerdown',button);tick(400);await emit('pointerup',button);assert.equal(context.started.length,1,'program controls must not start a long press');
 const count=context.opened.length;
 await emit('pointerdown',one);await emit('pointermove',one,{clientX:59});tick(40);
 await emit('pointerup',one,{clientX:59});await emit('click',one,{clientX:59});
 assert.equal(context.opened.length,count+1,'9px mouse jitter before release is still a click');assert.equal(context.opened.at(-1),'p1');
 await tap(two);assert.equal(context.opened.length,count+2);assert.equal(context.opened.at(-1),'p2','the following tap stays responsive');
 assert.equal(context.started.length,1,'neither click starts a sort');

 const clicks=context.opened.length,started=context.started.length;
 await emit('pointerdown',one);tick(20);
 await emit('pointermove',one,{clientY:72});assert.equal(context.started.length,started+1,'a quick vertical stroke starts sorting before the hold timer');
 await emit('pointerup',one,{clientY:72});await emit('click',one,{clientY:72});

 await emit('pointerdown',two);tick(20);
 await emit('pointermove',two,{clientX:78});assert.equal(context.started.length,started+1,'horizontal drift alone does not start a vertical reorder');
 await emit('pointermove',two,{clientX:78,clientY:68});assert.equal(context.started.length,started+2,'initial sideways drift must not swallow the subsequent vertical drag');
 await emit('pointerup',two,{clientX:78,clientY:68});await emit('click',two,{clientX:78,clientY:68});

 await emit('pointerdown',one);tick(15);await emit('pointerup',one,{clientY:95});
 assert.equal(context.started.length,started+3,'a fast stroke can first report displacement on release');
 await emit('click',one,{clientY:95});assert.equal(context.opened.length,clicks,'attempted reorders do not open program details');

 const touch={pointerType:'touch',pointerId:8};
 await emit('pointerdown',one,touch);tick(40);
 const move=await emit('pointermove',one,{...touch,clientY:84});
 assert.equal(move.defaultPrevented,false,'a finger swipe before the hold leaves native scrolling enabled');
 assert.equal((handlers.get('touchmove')||[]).length,0,'the pending hold removes its temporary touch listener');
 tick(400);await emit('pointerup',one,{...touch,clientY:84});await emit('click',one,{...touch,clientY:84});
 assert.equal(context.started.length,started+3,'scrolling before a long press never arms a later drag');
 assert.equal(context.opened.length,clicks,'the swipe does not accidentally open program details');
 await tap(two);assert.equal(context.opened.length,clicks+1,'the next ordinary click still works');
});

function checklistHarness(){
 const result=harness(undefined,{},'render=()=>globalThis.refreshChecklist?.();globalThis.checklist={switchViewMode,schoolChecklist,schoolChecklistGroups,schoolStatusControl,programStatusControl,handleField,toggleChecklistCountry,toggleAllChecklistCountries};');
 result.api.state.countries=archiveSample();
 return {...result,...result.context.checklist};
}

test('checklist: global search across countries restores the original board context',()=>{
 const {api,node,switchViewMode,schoolChecklist,schoolChecklistGroups}=checklistHarness(),state=api.state;
 state.countries.push({id:'empty-country',name:'Emptyland',code:'EE',region:'Y',schools:[]});
 Object.assign(state,{viewMode:'board',screen:'country',countryId:'a',expandedSchoolId:'one',query:'Second',status:'admitted',statusScope:'program',
   drawer:{countryId:'a',schoolId:'one'},programDrawer:{countryId:'a',schoolId:'one',programId:'p2'}});
 const original=JSON.stringify(state.countries);
 const schoolIds=()=>Array.from(schoolChecklistGroups()).flatMap(group=>Array.from(group.schools,s=>s.id));
 switchViewMode('list');
 assert.deepEqual([state.query,state.status,state.statusScope,state.drawer,state.programDrawer],['','','',null,null]);
 assert.deepEqual(Array.from(api.scopeCountries(),c=>c.id),['a','b','empty-country']);
 const html=schoolChecklist();
 assert.match(html,/Emptyland/);assert.match(html,/暂无学校/);
 assert.doesNotMatch(html,/data-action="(?:open-country|toggle-school-inline|open-school|open-program)"|data-drag-sort|data-program|Fourth|共同要求/);
 api.renderSummary();api.renderStatusBar();
 assert.doesNotMatch(node('#summary').innerHTML,/专业/);
 assert.match(node('#statusBar').innerHTML,/data-status-scope="school"/);
 assert.equal(node('#progressTitle').textContent,'学校申请进度');
 state.query=' tWo ';assert.deepEqual(schoolIds(),['two']);
 state.query='BB';assert.deepEqual(schoolIds(),['two']);
 state.query='学校一';assert.deepEqual(schoolIds(),['one']);
 for(const query of ['Fourth','共同要求']){
   state.query=query;assert.deepEqual(schoolIds(),[]);assert.match(schoolChecklist(),/没有符合/);
 }
 state.query='学校';state.status='submitted';state.statusScope='school';
 assert.deepEqual(schoolIds(),['one']);
 switchViewMode('board');
 assert.deepEqual([state.screen,state.countryId,state.expandedSchoolId,state.query,state.status,state.statusScope],
   ['country','a','one','Second','admitted','program']);
 assert.deepEqual(Array.from(api.scopeCountries(),c=>c.id),['a']);
 assert.equal(JSON.stringify(state.countries),original);assert.equal(api.pending,false);
});

test('checklist: all four school and program choices update their own records independently',()=>{
 const {api,schoolStatusControl,programStatusControl,handleField}=checklistHarness();
 const country=api.state.countries[0],school=country.schools[1],program=school.programs[0];
 const options=['undetermined','submitted','admitted','rejected'];
 for(const markup of [schoolStatusControl(country,school),programStatusControl(country,school,program)]){
   assert.deepEqual(Array.from(markup.matchAll(/<option value="([^"]+)"/g),m=>m[1]),options);
   assert.equal((markup.match(/ selected/g)||[]).length,1);
 }
 function change(dataset,value){
   handleField({type:'change',target:{dataset:{country:country.id,school:school.id,...dataset},value}});
 }
 const otherCountry=JSON.stringify(api.state.countries[1]),otherSchool=JSON.stringify(country.schools[0]);
 const originalPrograms=JSON.stringify(school.programs);
 api.setReady();
 for(const status of options){
   change({schoolStatus:''},status);
   assert.equal(api.schoolStatus(school),status);assert.equal(JSON.stringify(school.programs),originalPrograms);
 }
 const otherPrograms=JSON.stringify(school.programs.slice(1));
 for(const status of options){
   change({programStatus:'',program:program.id},status);
   assert.equal(program.status,status);assert.equal(api.schoolStatus(school),'rejected');
 }
 assert.equal(school.status,'waiting');assert.equal(program.legacyStatus,'waiting');
 assert.equal(JSON.stringify(school.programs.slice(1)),otherPrograms);
 assert.equal(JSON.stringify(country.schools[0]),otherSchool);assert.equal(JSON.stringify(api.state.countries[1]),otherCountry);
 assert.equal(api.pending,true);
});

test('checklist: edits remove filtered rows and move focus to the next school or search',()=>{
 const {api,context,node,schoolChecklist,schoolChecklistGroups,handleField,toggleChecklistCountry}=checklistHarness(),state=api.state;
 Object.assign(state,{viewMode:'list',query:'学校',status:'undetermined',statusScope:'school'});
 state.countries.splice(1,0,{id:'collapsed',name:'Folded country',schools:[{id:'hidden-school',nameZh:'隐藏学校',nameEn:'Hidden',programs:[]}]});
 for(const country of state.countries)for(const school of country.schools)school.applicationStatus='undetermined';
 toggleChecklistCountry('collapsed');
 const document=context.document,search=node('#search');
 search.focus=()=>{document.activeElement=search};
 function allControls(){
   const html=schoolChecklist();
   return Array.from(schoolChecklistGroups()).flatMap(({country,schools})=>{
     const group=checklistGroup(html,country.id);
     return Array.from(schools,school=>({
       dataset:{country:country.id,school:school.id,schoolStatus:''},value:school.applicationStatus,
       closest(selector){return selector==='[hidden]'&&!group.expanded?group:null},focus(){document.activeElement=this}
     }));
   });
 }
 let controls=allControls(),renders=0;
 context.refreshChecklist=()=>{renders++;controls=allControls()};
 document.querySelectorAll=selector=>{assert.equal(selector,'[data-school-status]');return controls};
 api.setReady();
 for(const [schoolId,nextId] of [['one','two'],['two','empty'],['empty',null]]){
   const control=controls.find(el=>el.dataset.school===schoolId);
   control.focus();control.value='submitted';handleField({type:'change',target:control});
   assert.doesNotMatch(schoolChecklist(),new RegExp('data-school="'+schoolId+'"'));
   assert.equal(document.activeElement,nextId?controls.find(el=>el.dataset.school===nextId):search);
 }
 assert.equal(renders,3);assert.equal(state.query,'学校');assert.equal(api.pending,true);
});

function checklistGroup(markup,countryId){
 const section=Array.from(markup.matchAll(/<section\b[^>]*\bdata-checklist-country="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g))
   .find(match=>match[1]===countryId);
 assert.ok(section,'missing checklist group '+countryId);
 const body=section[2];
 const toggle=body.match(/<button\b[^>]*\bclass="[^"]*\bchecklist-country-toggle\b[^"]*"[^>]*>/);
 const list=body.match(/<(?:ul|p)\b[^>]*\bclass="[^"]*\bchecklist-(?:rows|empty)\b[^"]*"[^>]*>/);
 assert.ok(toggle,'missing native country toggle');assert.ok(list,'missing school list or empty message');
 const expanded=toggle[0].match(/\baria-expanded="(true|false)"/);
 assert.ok(expanded,'missing expanded state on country toggle');
 const hidden=/\shidden(?:\s|=|>)/.test(list[0]);
 assert.equal(hidden,expanded[1]==='false','the displayed list must agree with the button state');
 const bodyId=list[0].match(/\bid="([^"]+)"/);
 assert.ok(bodyId);assert.ok(toggle[0].includes('aria-controls="'+bodyId[1]+'"'),'toggle must point to its own school list');
 return {expanded:expanded[1]==='true',body,bodyId:bodyId[1]};
}

test('checklist: each country can collapse without changing navigation, school counts, or saved data',()=>{
 const {api,node,context,schoolChecklist,toggleChecklistCountry}=checklistHarness(),state=api.state;
 state.countries.push({id:'c',name:'Emptyland',code:'EE',region:'Y',schools:[]});
 Object.assign(state,{viewMode:'list',screen:'country',countryId:'b',expandedSchoolId:'two'});
 api.setReady();const original=JSON.stringify(state.countries);
 function counts(){api.renderSummary();api.renderStatusBar();return [node('#summary').innerHTML,node('#statusBar').innerHTML]}
 const baselineCounts=counts();
 function expanded(){const html=schoolChecklist();return ['a','b','c'].map(id=>checklistGroup(html,id).expanded)}
 assert.deepEqual(expanded(),[true,true,true]);
 const body={id:checklistGroup(schoolChecklist(),'a').bodyId,hidden:false};
 const attributes=new Map([['aria-controls',body.id],['aria-expanded','true']]);
 const button={getAttribute:key=>attributes.get(key),setAttribute:(key,value)=>attributes.set(key,value)};
 context.document.getElementById=id=>id===body.id?body:null;
 context.refreshChecklist=()=>assert.fail('a disclosure should update its own group in place');
 toggleChecklistCountry('a',button);assert.deepEqual(expanded(),[false,true,true]);
 assert.equal(body.hidden,true);assert.equal(attributes.get('aria-expanded'),'false');
 toggleChecklistCountry('c');assert.deepEqual(expanded(),[false,true,false]);
 toggleChecklistCountry('a',button);assert.deepEqual(expanded(),[true,true,false]);
 assert.equal(body.hidden,false);assert.equal(attributes.get('aria-expanded'),'true');
 assert.match(checklistGroup(schoolChecklist(),'a').body,/2 所学校/);
 assert.match(checklistGroup(schoolChecklist(),'c').body,/0 所学校/);
 assert.deepEqual(counts(),baselineCounts);assert.equal(JSON.stringify(state.countries),original);
 assert.deepEqual([state.viewMode,state.screen,state.countryId,state.expandedSchoolId],['list','country','b','two']);
 assert.equal(api.pending,false);
});

test('checklist: search and status filters reveal matching schools and restore collapsed countries when cleared',()=>{
 const {api,schoolChecklist,toggleChecklistCountry,handleField}=checklistHarness(),state=api.state;
 state.viewMode='list';api.setReady();
 function search(value){handleField({type:'input',target:{id:'search',value,dataset:{},closest(){return null}}})}
 function group(){return checklistGroup(schoolChecklist(),'a')}
 toggleChecklistCountry('a');assert.equal(group().expanded,false);
 search('学校一');assert.equal(group().expanded,true);assert.match(group().body,/data-school="one"/);
 assert.doesNotMatch(group().body,/data-school="empty"/);
 toggleChecklistCountry('a');assert.equal(group().expanded,false);
 toggleChecklistCountry('a');assert.equal(group().expanded,true);
 search('');assert.equal(group().expanded,false);
 assert.equal(checklistGroup(schoolChecklist(),'b').expanded,true);
 state.status='submitted';state.statusScope='school';
 assert.equal(group().expanded,true);assert.match(group().body,/data-school="one"/);
 state.status='';state.statusScope='';assert.equal(group().expanded,false);
 assert.equal(api.pending,false);
});

function renderedBulkLabel(markup){
 const buttons=Array.from(markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g))
   .filter(button=>button[0].includes('data-action="toggle-all-checklist-countries"'));
 assert.ok(buttons.length<=1,'the checklist has at most one bulk action');
 return buttons.length?buttons[0][1].replace(/<[^>]*>/g,'').trim():null;
}

test('checklist: bulk collapse and expand stay in sync with individual countries and do not save',()=>{
 const {api,node,context,schoolChecklist,toggleChecklistCountry,toggleAllChecklistCountries}=checklistHarness(),state=api.state;
 state.countries.push({id:'c',name:'Emptyland',code:'EE',region:'Y',schools:[]});
 Object.assign(state,{viewMode:'list',screen:'country',countryId:'b',expandedSchoolId:'two'});
 api.setReady();const original=JSON.stringify(state.countries);
 context.refreshChecklist=()=>assert.fail('bulk toggles should keep the current rows and focus in place');
 const initialHtml=schoolChecklist(),bodies=new Map();
 const bulk={textContent:renderedBulkLabel(initialHtml),closest:()=>list};
 const toggles=state.countries.map(country=>{
   const group=checklistGroup(initialHtml,country.id);
   bodies.set(group.bodyId,{hidden:!group.expanded});
   const attrs=new Map([['aria-expanded',String(group.expanded)],['aria-controls',group.bodyId]]);
   return {closest:()=>list,getAttribute:key=>attrs.get(key),setAttribute:(key,value)=>attrs.set(key,value)};
 });
 const list={
   querySelectorAll(selector){assert.equal(selector,'.checklist-country-toggle');return toggles},
   querySelector(selector){
     if(selector.includes('toggle-all-checklist-countries'))return bulk;
     assert.match(selector,/aria-expanded/);return toggles.find(toggle=>toggle.getAttribute('aria-expanded')==='true')||null;
   }
 };
 context.document.getElementById=id=>bodies.get(id);
 function assertGroups(expected,label){
   const html=schoolChecklist();
   assert.deepEqual(['a','b','c'].map(id=>checklistGroup(html,id).expanded),expected);
   assert.equal(renderedBulkLabel(html),label);
   assert.deepEqual(toggles.map(toggle=>toggle.getAttribute('aria-expanded')==='true'),expected);
   assert.deepEqual(Array.from(bodies.values(),body=>!body.hidden),expected);
   assert.equal(bulk.textContent,label);
 }
 function counts(){api.renderSummary();api.renderStatusBar();return [node('#summary').innerHTML,node('#statusBar').innerHTML]}
 const initialCounts=counts();
 assertGroups([true,true,true],'全部收起');
 toggleChecklistCountry('b',toggles[1]);assertGroups([true,false,true],'全部收起');
 toggleAllChecklistCountries(bulk);assertGroups([false,false,false],'全部展开');
 toggleChecklistCountry('a',toggles[0]);assertGroups([true,false,false],'全部收起');
 toggleChecklistCountry('a',toggles[0]);assertGroups([false,false,false],'全部展开');
 toggleAllChecklistCountries(bulk);assertGroups([true,true,true],'全部收起');
 assert.deepEqual(counts(),initialCounts);assert.equal(JSON.stringify(state.countries),original);
 assert.deepEqual([state.viewMode,state.screen,state.countryId,state.expandedSchoolId],['list','country','b','two']);
 assert.equal(api.pending,false);
});

test('checklist: bulk toggles affect only countries in the current search or status results',()=>{
 for(const filter of ['search','status']){
   const {api,schoolChecklist,toggleChecklistCountry,toggleAllChecklistCountries}=checklistHarness(),state=api.state;
   Object.assign(state,{viewMode:'list',query:'',status:'',statusScope:''});
   api.setReady();toggleChecklistCountry('b'); // Unfiltered preference must survive temporary filtering.
   if(filter==='search')state.query='学校一';
   else Object.assign(state,{status:'submitted',statusScope:'school'});
   const original=JSON.stringify(state.countries);
   let html=schoolChecklist();
   assert.equal(checklistGroup(html,'a').expanded,true);
   assert.doesNotMatch(html,/data-checklist-country="b"/);
   toggleAllChecklistCountries();html=schoolChecklist();
   assert.equal(checklistGroup(html,'a').expanded,false);assert.equal(renderedBulkLabel(html),'全部展开');
   assert.equal(JSON.stringify(state.countries),original);

   // Another school enters the same filter after the bulk action.
   const other=state.countries[1].schools[0];
   if(filter==='search')other.nameZh='学校一分校';
   else other.applicationStatus='submitted';
   html=schoolChecklist();assert.equal(checklistGroup(html,'a').expanded,false);
   assert.equal(checklistGroup(html,'b').expanded,true);assert.equal(renderedBulkLabel(html),'全部收起');
   const updated=JSON.stringify(state.countries);
   toggleAllChecklistCountries();assert.equal(checklistGroup(schoolChecklist(),'b').expanded,false);
   toggleAllChecklistCountries();assert.equal(checklistGroup(schoolChecklist(),'b').expanded,true);
   Object.assign(state,{query:'',status:'',statusScope:''});html=schoolChecklist();
   assert.equal(checklistGroup(html,'a').expanded,true);assert.equal(checklistGroup(html,'b').expanded,false);

   state.query='no-such-school';assert.equal(renderedBulkLabel(schoolChecklist()),null);
   toggleAllChecklistCountries();assert.equal(JSON.stringify(state.countries),updated);assert.equal(api.pending,false);
 }
 const {api,schoolChecklist}=checklistHarness();
 api.state.countries=[];api.state.viewMode='list';assert.equal(renderedBulkLabel(schoolChecklist()),null);
});

function recommenderHarness(fetchImpl,extra={},uiSetup=''){
 const result=harness(fetchImpl,extra,
   'render=()=>{};toast=()=>{};globalThis.recommendations={programRecommenders,addProgramRecommender,setRecommenderSubmitted,removeProgramRecommender,renameProgramRecommender,importData};'+uiSetup);
 return {...result,...result.context.recommendations};
}

test('recommendations: reading older records leaves fields absent and issues no write',async()=>{
 const original=archiveSample(),methods=[];
 const {api,programRecommenders}=recommenderHarness(async(url,options)=>{
   methods.push(options.method||'GET');
   return {ok:true,headers:{get:()=> 'legacy'},json:async()=>({countries:structuredClone(original)})};
 });
 assert.equal(await api.load(),true);
 for(const country of api.state.countries)for(const school of country.schools)for(const program of school.programs){
   assert.equal(programRecommenders(program).length,0);assert.equal(Object.hasOwn(program,'recommenders'),false);
 }
 await api.flushSave();assert.deepEqual(methods,['GET']);assert.equal(api.pending,false);
});

test('recommendations: teachers, submitted counts and edits remain independent across programs and schools',()=>{
 const {api,programRecommenders,addProgramRecommender,setRecommenderSubmitted,renameProgramRecommender,removeProgramRecommender}=recommenderHarness();
 api.state.countries=archiveSample();
 const [first,sibling]=api.state.countries[0].schools[1].programs,other=api.state.countries[1].schools[0].programs[0];
 const before=JSON.stringify(api.state.countries);
 assert.equal(addProgramRecommender(first,'   '),null);assert.equal(JSON.stringify(api.state.countries),before);
 const teacherA=addProgramRecommender(first,'推荐人甲'),teacherB=addProgramRecommender(first,'推荐人乙');
 const sameName=addProgramRecommender(sibling,'推荐人甲'),otherSchool=addProgramRecommender(other,'推荐人甲');
 assert.ok(teacherA.id);assert.notEqual(teacherA.id,teacherB.id);
 assert.equal(teacherA.submitted,false);assert.equal(teacherB.submitted,false);
 function rows(program){return Array.from(programRecommenders(program),r=>[r.name,r.submitted])}
 setRecommenderSubmitted(first,teacherA.id,true);
 renameProgramRecommender(first,teacherB.id,'推荐人乙（已改名）');
 assert.deepEqual(rows(first),[['推荐人甲',true],['推荐人乙（已改名）',false]]);
 assert.equal(programRecommenders(first).filter(r=>r.submitted).length,1);
 assert.deepEqual(rows(sibling),[['推荐人甲',false]]);assert.deepEqual(rows(other),[['推荐人甲',false]]);
 const after=JSON.stringify(api.state.countries);
 for(const foreign of [sameName,otherSchool]){
   setRecommenderSubmitted(first,foreign.id,true);renameProgramRecommender(first,foreign.id,'新名字');removeProgramRecommender(first,foreign.id);
 }
 renameProgramRecommender(first,teacherA.id,'  ');assert.equal(JSON.stringify(api.state.countries),after);
 setRecommenderSubmitted(first,teacherA.id,false);assert.deepEqual(rows(first),[['推荐人甲',false],['推荐人乙（已改名）',false]]);
 removeProgramRecommender(first,teacherA.id);assert.deepEqual(rows(first),[['推荐人乙（已改名）',false]]);
 assert.equal(programRecommenders(first)[0].id,teacherB.id);
 removeProgramRecommender(first,teacherB.id);assert.equal(programRecommenders(first).length,0);
 assert.deepEqual(rows(sibling),[['推荐人甲',false]]);assert.deepEqual(rows(other),[['推荐人甲',false]]);
});

test('recommendations: saved teacher IDs, names, order and mixed submission states reload intact',async()=>{
 let stored={countries:archiveSample()};const methods=[];
 const transport=async(url,options)=>{
   const method=options.method||'GET';methods.push(method);
   if(method==='PUT'){stored=JSON.parse(options.body);return asyncSuccess()}
   return {ok:true,headers:{get:()=> 'saved'},json:async()=>structuredClone(stored)};
 };
 const editing=recommenderHarness(transport);assert.equal(await editing.api.load(),true);
 const program=editing.api.state.countries[0].schools[1].programs[0];
 const first=editing.addProgramRecommender(program,'第一位老师'),second=editing.addProgramRecommender(program,'第二位老师');
 editing.renameProgramRecommender(program,second.id,'第二位教授');editing.setRecommenderSubmitted(program,first.id,true);
 editing.api.save();await editing.api.flushSave();
 const reopened=recommenderHarness(transport);
 assert.equal(await reopened.api.load(),true);
 const school=reopened.api.state.countries[0].schools[1],rows=reopened.programRecommenders(school.programs[0]);
 assert.deepEqual(Array.from(rows,r=>[r.id,r.name,r.submitted]),[[first.id,'第一位老师',true],[second.id,'第二位教授',false]]);
 assert.equal(Object.hasOwn(school.programs[1],'recommenders'),false);
 assert.equal(school.programs[0].otherLegacyField,'keep');assert.equal(school.programs[0].status,program.status);
 assert.deepEqual(methods,['GET','PUT','GET']);assert.equal(reopened.api.pending,false);
});

test('recommendations: invalid imports are rejected before replacing or saving current records',()=>{
 const errors=[];
 class FileReader{readAsText(file){this.result=file;this.onload()}}
 const {api,importData}=recommenderHarness(undefined,{FileReader,alert:message=>errors.push(message)});
 const original=archiveSample(),current=original[0].schools[1].programs[0];
 current.recommenders=[{id:'teacher-keep',name:'原有老师',submitted:true}];
 api.state.countries=original;api.setReady();
 const before=JSON.stringify(original),valid={id:'teacher-x',name:'老师',submitted:false};
 for(const invalid of [null,{},'invalid',[null],[{...valid,id:''}],[{...valid,name:' '}],[{...valid,name:42}],
   [{id:'teacher-x',name:'老师'}],[{...valid,submitted:'false'}],[{...valid,submitted:0}],[valid,{...valid,name:'重复编号'}]]){
   const countries=archiveSample();countries[0].schools[1].programs[0].recommenders=invalid;
   const errorCount=errors.length;importData(JSON.stringify({countries}));
   assert.equal(errors.length,errorCount+1);assert.equal(api.state.countries,original);
   assert.equal(JSON.stringify(original),before);assert.equal(api.pending,false);
 }
 const countries=archiveSample();countries[0].schools[1].programs[0].recommenders=[valid];
 const errorCount=errors.length;importData(JSON.stringify({countries}));
 assert.equal(errors.length,errorCount);assert.deepEqual(Array.from(api.state.countries[0].schools[1].programs[0].recommenders,r=>r.id),['teacher-x']);
 assert.equal(api.pending,true);
});

test('recommendations: checklist entry stays compact and reports the selected school’s teacher progress',()=>{
 const {api,context,addProgramRecommender,setRecommenderSubmitted}=recommenderHarness(undefined,{},
   'globalThis.referenceViews={schoolReferencesLabel,recommendationPanel,schoolRecommendationsRow};');
 const {schoolReferencesLabel,recommendationPanel,schoolRecommendationsRow}=context.referenceViews;
 api.state.countries=archiveSample();
 const country=api.state.countries[0],school=country.schools[1],first=school.programs[0],second=school.programs[1];
 const other=api.state.countries[1].schools[0];
 first.status='submitted';second.status='admitted';other.programs[0].status='rejected';
 assert.equal(schoolReferencesLabel(school),'推荐信');
 for(const name of ['推荐人甲','推荐人乙','推荐人丙 & 推荐人丁'])addProgramRecommender(first,name);
 setRecommenderSubmitted(first,first.recommenders[0].id,true);
 const otherTeacher=addProgramRecommender(other.programs[0],'外校老师');
 setRecommenderSubmitted(other.programs[0],otherTeacher.id,true);
 assert.equal(schoolReferencesLabel(school),'推荐信 1/3');assert.equal(schoolReferencesLabel(other),'推荐信 1/1');
 const before=JSON.stringify(api.state.countries);
 const row=schoolRecommendationsRow(country,school);
 assert.match(row,/data-action="toggle-recommendations"/);
 assert.doesNotMatch(row,/First|Second|Third|推荐人甲|外校老师/);
 const panel=recommendationPanel(school);
 assert.match(panel,/First/);assert.match(panel,/推荐人甲/);assert.match(panel,/推荐人丙 &amp; 推荐人丁/);
 assert.match(panel.replace(/<[^>]*>/g,' '),/已提交\s*1\s*\/\s*3/);
 assert.doesNotMatch(panel,/Fourth|外校老师/);assert.equal(JSON.stringify(api.state.countries),before);
 const next=addProgramRecommender(second,'推荐人甲');assert.equal(schoolReferencesLabel(school),'推荐信 1/4');
 setRecommenderSubmitted(second,next.id,true);assert.equal(schoolReferencesLabel(school),'推荐信 2/4');
});

function accountSample(){
 return [{id:'account-test',label:'测试申请平台',username:' demo.user@example.test ',password:'  Fictional! "密码" <demo>  ',url:'https://apply.example.test/login?q=1&round=2',note:'仅作测试\n第二行'}];
}

function accountHarness(fetchImpl,extra={},setup=''){
 const result=harness(fetchImpl,extra,
   'render=()=>{};toast=()=>{};globalThis.accountsApi={applicationAccounts,addApplicationAccount,updateApplicationAccount,removeApplicationAccount,importData,handleField};'+setup);
 return {...result,...result.context.accountsApi};
}

test('accounts: older files stay optional and school or program saves preserve populated accounts',async()=>{
 const writes=[];let saved={countries:archiveSample()};
 const transport=async(url,options)=>{
   if(options.method==='PUT'){writes.push(JSON.parse(options.body));return asyncSuccess()}
   return {ok:true,headers:{get:()=> 'accounts-initial'},json:async()=>structuredClone(saved)};
 };
 const old=accountHarness(transport);assert.equal(await old.api.load(),true);
 assert.equal(old.applicationAccounts().length,0);assert.equal(old.api.state.accounts,undefined);
 assert.equal(old.removeApplicationAccount('missing'),false);old.api.normalizeData();
 assert.equal(writes.length,0);assert.equal(old.api.pending,false);
 old.api.save();await old.api.flushSave();assert.equal(Object.hasOwn(writes.at(-1),'accounts'),false);
 saved={countries:archiveSample(),accounts:accountSample()};
 const editing=accountHarness(transport);assert.equal(await editing.api.load(),true);
 assert.ok(editing.applicationAccounts().every(account=>!Object.hasOwn(account,'highlight')));
 for(const dataset of [{country:'a',school:'one',schoolStatus:''},{country:'a',school:'one',program:'p1',programStatus:''}]){
   editing.handleField({type:'change',target:{dataset,value:'admitted'}});
   await editing.api.flushSave();assert.deepEqual(writes.at(-1).accounts,saved.accounts);
 }
 assert.equal(writes.at(-1).countries[0].schools[1].applicationStatus,'admitted');
 assert.equal(writes.at(-1).countries[0].schools[1].programs[0].status,'admitted');
});

test('accounts: add, update and delete preserve exact login values and isolate unrelated records',()=>{
 const {api,applicationAccounts,addApplicationAccount,updateApplicationAccount,removeApplicationAccount}=accountHarness();
 api.state.countries=archiveSample();api.setReady();const original=JSON.stringify(api.state.countries);
 const fields=accountSample()[0];
 assert.equal(addApplicationAccount({...fields,label:' '}),null);assert.equal(addApplicationAccount({...fields,username:' '}),null);
 assert.equal(api.state.accounts,undefined);
 let first=addApplicationAccount(fields);
 const second=addApplicationAccount({...fields,password:'Other fictional password'});
 assert.ok(first.id);assert.notEqual(first.id,second.id);
 assert.equal(first.username,fields.username);assert.equal(first.password,fields.password);assert.equal(first.note,fields.note);
 assert.equal(applicationAccounts().length,2);const unchangedSecond=JSON.stringify(second);
 assert.equal(updateApplicationAccount(first.id,{password:' revised fictional password \n',note:'Updated\nNote'}),true);
 first=applicationAccounts().find(account=>account.id===first.id);
 assert.equal(first.password,' revised fictional password \n');assert.equal(first.username,fields.username);
 assert.equal(updateApplicationAccount(first.id,{password:first.password}),false);
 assert.equal(updateApplicationAccount('unknown',{label:'Changed'}),false);
 const before=JSON.stringify(applicationAccounts());
 assert.equal(updateApplicationAccount(first.id,{label:'Should not commit',url:'javascript:alert(1)'}),false);
 assert.equal(JSON.stringify(applicationAccounts()),before);
 assert.equal(JSON.stringify(second),unchangedSecond);assert.equal(JSON.stringify(api.state.countries),original);
 assert.equal(removeApplicationAccount(first.id),true);assert.equal(applicationAccounts()[0],second);
 assert.equal(removeApplicationAccount(first.id),false);assert.equal(removeApplicationAccount(second.id),true);
 assert.equal(applicationAccounts().length,0);assert.equal(api.state.accounts,undefined);assert.equal(api.pending,false);
});

test('accounts: export, import, save and reload preserve all account fields without touching school data',async()=>{
 let blob,clicked=false,written;
 class TestURL extends URL{static createObjectURL(value){blob=value;return 'blob:accounts-test'}static revokeObjectURL(){}}
 class FileReader{readAsText(file){this.result=file;this.onload()}}
 const anchor={click(){clicked=true},remove(){}},node={addEventListener(){}};
 const document={querySelector:()=>node,addEventListener(){},createElement:()=>anchor,body:{appendChild(){}}};
 const source=accountHarness(undefined,{Blob,URL:TestURL,document});
 source.api.state.countries=archiveSample();source.api.state.accounts=[{...accountSample()[0],highlight:'sky'}];
 const schools=JSON.stringify(source.api.state.countries);source.api.exportData();
 assert.equal(clicked,true);const exported=JSON.parse(await blob.text());
 assert.deepEqual(exported.accounts,source.api.state.accounts);assert.equal(exported.accounts[0].highlight,'sky');assert.equal(JSON.stringify(exported.countries),schools);
 const importing=accountHarness(async(url,options)=>{written=JSON.parse(options.body);return asyncSuccess()},
   {FileReader,alert:message=>assert.fail(message)});
 importing.api.state.countries=archiveSample();importing.api.setReady();
 importing.importData(JSON.stringify(exported));await importing.api.flushSave();
 assert.deepEqual(written.accounts,exported.accounts);
 const reopened=accountHarness(async()=>({ok:true,headers:{get:()=> 'reloaded'},json:async()=>structuredClone(written)}));
 assert.equal(await reopened.api.load(),true);
 assert.deepEqual(JSON.parse(JSON.stringify(reopened.applicationAccounts())),exported.accounts);
 assert.equal(reopened.api.pending,false);
 const changed=structuredClone(written.accounts);changed[0].password='Reloaded fake pass';
 reopened.updateApplicationAccount(changed[0].id,{password:changed[0].password});
 assert.deepEqual(JSON.parse(JSON.stringify(reopened.applicationAccounts())),changed);
 assert.equal(JSON.stringify(reopened.api.state.countries),JSON.stringify(importing.api.state.countries));
});

test('accounts: malformed imports preserve the current schools and accounts; old backups remove accounts',()=>{
 class FileReader{readAsText(file){this.result=file;this.onload()}}
 const errors=[];const {api,importData}=accountHarness(undefined,{FileReader,alert:message=>errors.push(message)});
 const countries=archiveSample(),accounts=accountSample();
 api.state.countries=countries;api.state.accounts=accounts;api.setReady();
 const valid=accountSample()[0],invalid=[null,{},'invalid',[null],[{}],
   [{...valid,id:''}],[{...valid,label:' '}],[{...valid,username:' '}],[{...valid,highlight:false}],[valid,{...valid,label:'Duplicate ID'}]];
 for(const key of ['id','label','username','password','url','note']){
   invalid.push([{...valid,[key]:false}]);
   const missing={...valid};delete missing[key];invalid.push([missing]);
 }
 for(const url of ['javascript:alert(1)','data:text/plain,test','file:///C:/test','ftp://example.test','https://','invalid url']){
   invalid.push([{...valid,url}]);
 }
 const snapshot=JSON.stringify({countries,accounts});
 for(const bad of invalid){
   const count=errors.length;importData(JSON.stringify({countries:archiveSample(),accounts:bad}));
   assert.equal(errors.length,count+1);assert.equal(api.state.countries,countries);assert.equal(api.state.accounts,accounts);
   assert.equal(JSON.stringify({countries,accounts}),snapshot);assert.equal(api.pending,false);
 }
 const accountIdMatchesSchool={...valid,id:'one',url:'',password:'',note:''};
 assert.doesNotThrow(()=>api.validateData({countries:archiveSample(),accounts:[accountIdMatchesSchool]}));
 const count=errors.length;importData(JSON.stringify({countries:archiveSample()}));
 assert.equal(errors.length,count);assert.equal(api.state.accounts,undefined);assert.equal(api.pending,true);
});

test('accounts: the removed reset action leaves all records intact and never saves',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
 assert.doesNotMatch(html,/data-action=["']reset["']/);
 const clicks=[],writes=[],node={addEventListener(){}};
 const document={querySelector:()=>node,querySelectorAll:()=>[],addEventListener(type,fn){if(type==='click')clicks.push(fn)}};
 const {api,context,applicationAccounts}=accountHarness(async(url,options)=>{writes.push(JSON.parse(options.body));return asyncSuccess()},
   {document},'globalThis.resetConfirmations=0;requestConfirmation=async()=>{resetConfirmations++;return true};');
 const countries=archiveSample(),accounts=accountSample(),before=JSON.stringify({countries,accounts});
 api.state.countries=countries;api.state.accounts=accounts;api.setReady();
 const button={dataset:{action:'reset'},closest(selector){return selector==='[data-action]'?this:null}};
 for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
 assert.equal(context.resetConfirmations,0);assert.equal(api.state.countries,countries);assert.equal(applicationAccounts(),accounts);
 assert.equal(JSON.stringify({countries:api.state.countries,accounts:api.state.accounts}),before);
 assert.equal(api.pending,false);await api.flushSave();assert.equal(writes.length,0);
});

test('accounts: cross-window refresh applies account-only edits, removals and validates before replacement',async()=>{
 let remote={countries:archiveSample(),accounts:accountSample()},revision='remote-one',renders=0;
 const {api,context,applicationAccounts}=accountHarness(async()=>({
   ok:true,status:200,headers:{get:()=>revision},json:async()=>structuredClone(remote)
 }),{},'render=()=>{globalThis.onAccountRefresh()};');
 context.onAccountRefresh=()=>{renders++};
 api.state.countries=archiveSample();api.setReady();await api.syncExternalChanges();
 assert.deepEqual(JSON.parse(JSON.stringify(applicationAccounts())),remote.accounts);assert.equal(renders,1);
 revision='remote-two';remote.accounts[0].password='Changed in fake second window';await api.syncExternalChanges();
 assert.equal(applicationAccounts()[0].password,remote.accounts[0].password);assert.equal(renders,2);
 const accounts=api.state.accounts,countries=api.state.countries;
 revision='invalid-remote';remote.accounts[0].password=false;await api.syncExternalChanges();
 assert.equal(api.state.accounts,accounts);assert.equal(api.state.countries,countries);assert.equal(renders,2);
 revision='remote-legacy';delete remote.accounts;await api.syncExternalChanges();
 assert.equal(api.state.accounts,undefined);assert.equal(renders,3);assert.equal(api.pending,false);
});

test('accounts: late account refresh cannot replace a newer saved login',async()=>{
 let finishRead,reading;const parsed=new Promise(resolve=>reading=resolve);
 const {api,updateApplicationAccount}=accountHarness(async(url,options)=>options.method==='PUT'?asyncSuccess():({
   ok:true,status:200,headers:{get:()=> 'remote-old'},json(){reading();return new Promise(resolve=>finishRead=resolve)}
 }));
 api.state.countries=archiveSample();api.state.accounts=accountSample();api.setReady();
 const pending=api.syncExternalChanges();await parsed;
 updateApplicationAccount('account-test',{password:'Newly saved fictional password'});api.save();await api.flushSave();
 finishRead({countries:archiveSample(),accounts:accountSample()});await pending;
 assert.equal(api.state.accounts[0].password,'Newly saved fictional password');assert.equal(api.pending,false);
});

test('accounts: ordering preserves all records and fields across saving and reloading',async()=>{
 let written;const {api,applicationAccounts}=accountHarness(async(url,options)=>{written=JSON.parse(options.body);return asyncSuccess()});
 api.state.countries=archiveSample();api.state.modal={type:'accounts',data:{scrollTop:0}};
 api.state.accounts=['first','middle','last'].map((id,index)=>({...accountSample()[0],id,label:id,highlight:index===0?'mint':undefined}));
 api.setReady();
 const records=api.state.accounts.slice(),countries=JSON.stringify(api.state.countries),expected=[records[2],records[1],records[0]];
 assert.equal(api.applyLiveSortOrder({type:'account',originalOrder:['first','middle','last']},['last','middle','first']),true);
 assert.deepEqual(Array.from(applicationAccounts()),expected);
 assert.equal(applicationAccounts()[1],records[1]);
 api.save();await api.flushSave();
 assert.equal(JSON.stringify(written.accounts),JSON.stringify(expected));assert.equal(JSON.stringify(written.countries),countries);
 assert.equal(Object.hasOwn(written,'modal'),false);
 const reloaded=accountHarness(async()=>({ok:true,headers:{get:()=> 'reordered'},json:async()=>structuredClone(written)}));
 assert.equal(await reloaded.api.load(),true);
 assert.equal(JSON.stringify(reloaded.applicationAccounts()),JSON.stringify(expected));
 assert.equal(Object.hasOwn(reloaded.applicationAccounts()[1],'highlight'),false);
});

test('accounts: stale, duplicate and foreign sort IDs cannot partially reorder records',()=>{
 const {api,applicationAccounts}=accountHarness();api.state.countries=archiveSample();api.state.modal={type:'accounts',data:{query:''}};
 api.state.accounts=['first','hidden','last'].map(id=>({...accountSample()[0],id}));
 const records=api.state.accounts.slice(),before=JSON.stringify(records);
 for(const [originalOrder,order] of [
   [['first','last'],['last','last']],
   [['first','last'],['last','missing']],
   [['first','missing'],['missing','first']],
   [['first','last'],['last']],
   [['first','first'],['first','first']],
   [['first','last'],['first','last']]
 ]){
   assert.equal(api.applyLiveSortOrder({type:'account',originalOrder},order),false);
   assert.equal(JSON.stringify(applicationAccounts()),before);assert.equal(api.pending,false);
   assert.ok(applicationAccounts().every((record,index)=>record===records[index]));
 }
});

test('accounts: the floating manager and editor preserve the checklist and restore the opening focus',()=>{
 const {api,node,context,handleField}=accountHarness(undefined,{window:{addEventListener(){},scrollTo(){assert.fail('modal opening must not scroll the main page')}}},
   'globalThis.accountViews={openApplicationAccounts,openApplicationAccountEditor,closeModal,renderAccountManager};');
 const {openApplicationAccounts,openApplicationAccountEditor,closeModal,renderAccountManager}=context.accountViews;
 Object.assign(api.state,{countries:archiveSample(),accounts:accountSample(),viewMode:'list',screen:'country',countryId:'a',query:'学校',status:'submitted',statusScope:'school'});
 api.setReady();const before=JSON.stringify(api.state.countries),accounts=JSON.stringify(api.state.accounts);
 let focused='',shown=false;
 const trigger={isConnected:true,focus(){focused='entry'}};
 node('#modalMask').classList={add(){shown=true},remove(){shown=false}};
 node('#modalMask input').focus=()=>{focused='input'};
 node('#modalMask [data-action="add-account"]').focus=()=>{focused='add'};
 context.document.querySelectorAll=()=>[];
 node('#view').innerHTML='existing checklist';
 openApplicationAccounts(trigger);
 assert.equal(api.state.modal.type,'accounts');assert.equal(focused,'add');assert.equal(shown,true);
 const html=node('#modalMask').innerHTML;
 assert.match(html,/申请账户/);assert.match(html,/role="dialog"/);assert.match(html,/aria-modal="true"/);
 assert.match(html,/data-drag-sort="account"/);assert.doesNotMatch(html,/Fictional!/);
 assert.equal(node('#view').innerHTML,'existing checklist');
 node('#modalMask .account-list').scrollTop=172;
 const parent=api.state.modal.data;
 openApplicationAccountEditor('account-test');
 assert.equal(api.state.modal.type,'account-edit');assert.equal(api.state.modal.data.parent,parent);
 assert.equal(parent.scrollTop,172);
 closeModal();
 assert.equal(api.state.modal.type,'accounts');assert.equal(api.state.modal.data,parent);
 assert.equal(node('#modalMask .account-list').scrollTop,172);
 renderAccountManager();assert.match(node('#modalMask').innerHTML,/data-account-id="account-test"/);
 assert.equal(api.state.query,'学校');
 closeModal();
 assert.equal(api.state.modal,null);assert.equal(focused,'entry');assert.equal(shown,false);
 assert.equal(node('#view').innerHTML,'existing checklist');
 assert.deepEqual([api.state.viewMode,api.state.screen,api.state.countryId,api.state.query,api.state.status,api.state.statusScope],
   ['list','country','a','学校','submitted','school']);
 assert.equal(JSON.stringify(api.state.countries),before);assert.equal(JSON.stringify(api.state.accounts),accounts);
 assert.equal(api.pending,false);
});

test('accounts: highlight clicks cycle the shared colours and save only that account in place',async()=>{
 const clicks=[],writes=[],node={addEventListener(){}};
 const document={querySelector:()=>node,querySelectorAll:()=>[],addEventListener(type,fn){if(type==='click')clicks.push(fn)}};
 const {api,context}=accountHarness(async(url,options)=>{writes.push(JSON.parse(options.body));return asyncSuccess()},
   {document},'render=()=>{throw new Error("account highlight must update its card in place")};globalThis.accountRowsForTest=accountManagerRows;');
 api.state.countries=archiveSample();api.state.accounts=[...accountSample(),{...accountSample()[0],id:'other-account',label:'另一平台'}];
 api.state.modal={type:'accounts',data:{query:''}};api.setReady();
 const expected=structuredClone(api.state.accounts),schools=JSON.stringify(api.state.countries);
 let highlighted=false,style='',focusCalls=0,button;
 const card={
   dataset:{accountId:'account-test'},classList:{toggle(name,value){assert.equal(name,'highlighted');highlighted=value}},
   setAttribute(name,value){assert.equal(name,'style');style=value},
   querySelector:()=>button
 };
 function makeButton(){
   return {dataset:{action:'cycle-account-highlight'},
     closest(selector){return selector==='[data-action]'?this:selector==='.account-card'?card:null},
     set outerHTML(html){assert.match(html,/cycle-account-highlight/);button=makeButton()},
     focus(options){assert.equal(options.preventScroll,true);document.activeElement=this;focusCalls++}
   };
 }
 button=makeButton();
 for(const colour of ['amber','mint','sky','rose',null]){
   document.activeElement=button;const target=button;
   for(const click of clicks)await click({target,preventDefault(){},stopPropagation(){}});
   if(colour)expected[0].highlight=colour;else delete expected[0].highlight;
   assert.equal(highlighted,!!colour);assert.equal(document.activeElement,button);assert.equal(api.pending,true);
   if(colour)assert.match(style,/--hi:/);else assert.equal(style,'');
   await api.flushSave();assert.deepEqual(writes.at(-1).accounts,expected);
   assert.equal(JSON.stringify(api.state.countries),schools);
 }
 assert.equal(focusCalls,5);assert.equal(writes.length,5);
 assert.equal(Object.hasOwn(api.state.accounts[1],'highlight'),false);
 assert.doesNotMatch(context.accountRowsForTest(),/Fictional!/);
 card.dataset.accountId='missing';
 for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
 assert.equal(api.pending,false);assert.deepEqual(JSON.parse(JSON.stringify(api.state.accounts)),expected);
});

test('accounts: an open manager or editor defers cross-window replacement until closed',async()=>{
 let reads=0;
 const remote={countries:archiveSample(),accounts:accountSample()};remote.accounts[0].password='Different fictional password';
 const {api}=accountHarness(async()=>{reads++;return {ok:true,status:200,headers:{get:()=> 'remote-modal'},json:async()=>structuredClone(remote)}});
 Object.assign(api.state,{countries:archiveSample(),accounts:accountSample(),modal:{type:'accounts',data:{scrollTop:150}}});
 api.setReady();const original=api.state.accounts,parent=api.state.modal.data;
 await api.syncExternalChanges();assert.equal(reads,0);assert.equal(api.state.accounts,original);
 api.state.modal={type:'account-edit',data:{accountId:'account-test',parent}};
 await api.syncExternalChanges();assert.equal(reads,0);assert.equal(api.state.accounts,original);
 api.state.modal=null;await api.syncExternalChanges();
 assert.equal(reads,1);assert.equal(api.state.accounts[0].password,remote.accounts[0].password);assert.equal(api.pending,false);
});

test('accounts: the manager displays every account even when old search state remains',()=>{
 const {api,node,context}=accountHarness(undefined,{},'globalThis.renderAccountsForTest=renderAccountManager;');
 const accounts=[...accountSample(),{...accountSample()[0],id:'another-account',label:'另一个平台',username:'another-user'}];
 Object.assign(api.state,{countries:archiveSample(),accounts,modal:{type:'accounts',data:{query:'no matching account',scrollTop:0}}});
 node('#modalMask').classList={add(){}};
 api.setReady();const before=JSON.stringify(accounts);
 context.renderAccountsForTest();const html=node('#modalMask').innerHTML;
 assert.doesNotMatch(html,/account-search/);
 assert.match(html,/data-account-id="account-test"/);assert.match(html,/data-account-id="another-account"/);
 assert.equal(JSON.stringify(api.state.accounts),before);assert.equal(api.pending,false);
});

test('interaction: account dragging includes internal list scrolling without an initial offset jump',()=>{
 const {context}=harness(undefined,{},'globalThis.scrollSort={captureLiveSortSlots,liveSortPoint,desiredLiveSortIndex,set(value){dragSort=value}};');
 const sort=context.scrollSort;
 function card(id,top){
   return {dataset:{dragSort:'account',accountId:id},matches:selector=>selector==='[data-drag-sort="account"]',
     getBoundingClientRect:()=>({left:100,top,width:100,height:100})};
 }
 const source=card('first',200),last=card('last',500);
 const container={scrollTop:200,children:[source,last],getBoundingClientRect:()=>({left:100,top:200})};
 const active={type:'account',source,container,originalOrder:['first','last'],offsetX:50,offsetY:50,width:100,height:100};
 sort.set(active);assert.equal(sort.captureLiveSortSlots(active),true);assert.equal(active.containerScrollTop,200);
 const pointer={clientX:150,clientY:250},initial=sort.liveSortPoint(pointer,active);
 assert.equal(initial.y,active.slots[0].y);assert.equal(sort.desiredLiveSortIndex(initial,active),0);
 container.scrollTop=500;
 const scrolled=sort.liveSortPoint(pointer,active);
 assert.equal(scrolled.x,initial.x);assert.equal(scrolled.y,initial.y+300);
 assert.equal(sort.desiredLiveSortIndex(scrolled,active),1);
 container.scrollTop=200;assert.equal(sort.liveSortPoint(pointer,active).y,initial.y);
});

test('accounts: compact rows retain long login values and copy the full stored credentials',async()=>{
 const copied=[],username=' '+('demo-user-'.repeat(45))+'@example.test ',password='  Fictional-'+('long-secret-'.repeat(35))+'  ';
 const {api,context}=accountHarness(undefined,{navigator:{clipboard:{writeText:async value=>copied.push(value)}}},
   'globalThis.compactAccount={accountManagerRows,copyApplicationAccountField};');
 api.state.countries=archiveSample();api.state.accounts=[{...accountSample()[0],username,password}];
 api.state.modal={type:'accounts',data:{query:''}};api.setReady();
 const before=JSON.stringify(api.state.accounts),html=context.compactAccount.accountManagerRows();
 assert.ok(html.includes('value="'+username+'"'),'clipping must preserve the complete input value');
 assert.doesNotMatch(html,/Fictional-long-secret/);
 const card={dataset:{accountId:'account-test'}};
 for(const accountField of ['username','password']){
   await context.compactAccount.copyApplicationAccountField({
     dataset:{accountField},closest:selector=>selector==='.account-card'?card:null
   });
 }
 assert.deepEqual(copied,[username,password]);
 assert.equal(JSON.stringify(api.state.accounts),before);assert.equal(api.pending,false);
});

test('accounts: eye controls reveal and hide the exact long password without saving data',async()=>{
 const clicks=[],node={addEventListener(){}},password='  '+('Fictional-secret-'.repeat(40))+'  ';
 const listInput={type:'password',value:'••••••••'},editorInput={type:'password',value:password};
 const document={querySelector:selector=>selector==='#account-password'?editorInput:node,querySelectorAll:()=>[],
   addEventListener(type,fn){if(type==='click')clicks.push(fn)}};
 const {api}=accountHarness(undefined,{document});api.state.countries=archiveSample();
 api.state.accounts=[{...accountSample()[0],password}];api.state.modal={type:'accounts',data:{}};api.setReady();
 const before=JSON.stringify(api.state.accounts);
 const card={dataset:{accountId:'account-test'},querySelector:()=>listInput};
 for(const [action,input,hiddenValue] of [
   ['toggle-account-password',listInput,'••••••••'],
   ['toggle-account-editor-password',editorInput,password]
 ]){
   const attrs=new Map(),button={dataset:{action},innerHTML:'',
     closest:selector=>selector==='[data-action]'?button:selector==='.account-card'?card:null,
     setAttribute:(key,value)=>attrs.set(key,value)
   };
   if(action==='toggle-account-editor-password')api.state.modal={type:'account-edit',data:{accountId:'account-test'}};
   for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
   assert.equal(input.type,'text');assert.equal(input.value,password);assert.equal(attrs.get('aria-pressed'),'true');
   assert.match(attrs.get('aria-label'),/隐藏/);assert.match(button.innerHTML,/<svg/);
   for(const click of clicks)await click({target:button,preventDefault(){},stopPropagation(){}});
   assert.equal(input.type,'password');assert.equal(input.value,hiddenValue);assert.equal(attrs.get('aria-pressed'),'false');
   assert.match(attrs.get('aria-label'),/显示/);assert.equal(JSON.stringify(api.state.accounts),before);assert.equal(api.pending,false);
 }
});

test('recommendations: panel and school totals include only submitted or decided programs while the board retains all programs',()=>{
 const {api,context}=recommenderHarness(undefined,{},'globalThis.referenceFilter={recommendationPrograms,schoolReferencesLabel,recommendationPanel};');
 const {recommendationPrograms,schoolReferencesLabel,recommendationPanel}=context.referenceFilter;
 api.state.countries=archiveSample();const school=api.state.countries[0].schools[1];
 const statuses=['submitted','admitted','rejected','waiting','undetermined','preparing','waiting_open','open','withdrawn','unknown',undefined];
 school.programs=statuses.map((status,index)=>({
   id:'mixed-program-'+index,name:'Program '+index,status,
   recommenders:[{id:'mixed-teacher-'+index+'-a',name:'Teacher '+index+' A',submitted:true},{id:'mixed-teacher-'+index+'-b',name:'Teacher '+index+' B',submitted:false}]
 }));
 school.applicationStatus='undetermined';
 Object.assign(api.state,{screen:'country',countryId:'a',query:'',status:'',statusScope:''});
 api.setReady();const before=JSON.stringify(api.state.countries),eligible=school.programs.slice(0,4).map(p=>p.id);
 assert.deepEqual(Array.from(recommendationPrograms(school),p=>p.id),eligible);
 const panel=recommendationPanel(school);
 assert.deepEqual(Array.from(panel.matchAll(/data-program="([^"]+)"/g),match=>match[1]),eligible);
 assert.equal(schoolReferencesLabel(school),'推荐信 4/8');
 assert.deepEqual(Array.from(api.visiblePrograms(school),p=>p.id),school.programs.map(p=>p.id));
 const notApplied={...school,programs:school.programs.slice(4)};
 assert.match(recommendationPanel(notApplied),/ref-empty/);
 assert.doesNotMatch(recommendationPanel(notApplied),/data-program=|mixed-teacher-/);
 assert.equal(schoolReferencesLabel(notApplied),'推荐信');
 assert.equal(JSON.stringify(api.state.countries),before);assert.equal(api.pending,false);
});

test('recommendations: changing a program status hides and restores its saved teachers without changing their data',async()=>{
 let stored;const methods=[];
 const transport=async(url,options)=>{
   const method=options.method||'GET';methods.push(method);
   if(method==='PUT'){stored=JSON.parse(options.body);return asyncSuccess()}
   return {ok:true,headers:{get:()=> 'reference-status'},json:async()=>structuredClone(stored)};
 };
 const expose='globalThis.referenceStatus={schoolReferencesLabel,recommendationPanel,handleField};';
 const source=recommenderHarness(transport,{},expose);
 source.api.state.countries=archiveSample();
 const school=source.api.state.countries[0].schools[1],program=school.programs[0];
 school.programs=[program];program.status='submitted';
 program.recommenders=[{id:'status-teacher-a',name:'Teacher A',submitted:true},{id:'status-teacher-b',name:'Teacher B',submitted:false}];
 const original=structuredClone(program.recommenders),identicalArray=program.recommenders;
 source.api.setReady();
 assert.equal(source.context.referenceStatus.schoolReferencesLabel(school),'推荐信 1/2');
 source.context.referenceStatus.handleField({type:'change',target:{
   dataset:{country:'a',school:'one',program:'p1',programStatus:''},value:'undetermined'
 }});
 assert.equal(program.recommenders,identicalArray);
 assert.equal(source.context.referenceStatus.schoolReferencesLabel(school),'推荐信');
 assert.doesNotMatch(source.context.referenceStatus.recommendationPanel(school),/data-program=|status-teacher-/);
 await source.api.flushSave();
 assert.deepEqual(stored.countries[0].schools[1].programs[0].recommenders,original);
 const reader=recommenderHarness(transport,{},expose);assert.equal(await reader.api.load(),true);
 const reloaded=reader.api.state.countries[0].schools[1];
 assert.equal(reader.context.referenceStatus.schoolReferencesLabel(reloaded),'推荐信');
 assert.equal(reader.api.pending,false);
 reader.context.referenceStatus.handleField({type:'change',target:{
   dataset:{country:'a',school:'one',program:'p1',programStatus:''},value:'admitted'
 }});
 assert.equal(reader.context.referenceStatus.schoolReferencesLabel(reloaded),'推荐信 1/2');
 assert.match(reader.context.referenceStatus.recommendationPanel(reloaded),/status-teacher-a/);
 assert.match(reader.context.referenceStatus.recommendationPanel(reloaded),/status-teacher-b/);
 await reader.api.flushSave();
 assert.deepEqual(stored.countries[0].schools[1].programs[0].recommenders,original);
 assert.equal(stored.countries[0].schools[1].programs[0].status,'admitted');
 assert.deepEqual(methods,['PUT','GET','PUT']);
});
