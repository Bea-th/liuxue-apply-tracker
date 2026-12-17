const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
test('local API: conditional reads, external edits, concurrent revision conflict, roundtrip and atomic backup',async()=>{
 const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'tracker-api-'));
 const child=spawn(process.execPath,[path.join(root,'server.js')],{cwd:root,env:{...process.env,PORT:'0',TRACKER_NO_OPEN:'1',TRACKER_DATA_DIR:dir},windowsHide:true,stdio:['ignore','pipe','inherit']});
 try{
  const base=await new Promise((resolve,reject)=>{
   let output='';
   const timeout=setTimeout(()=>reject(new Error('Test server startup timed out')),10000);
   child.once('error',err=>{clearTimeout(timeout);reject(err)});
   child.once('exit',()=>{clearTimeout(timeout);reject(new Error('Test server exited before startup'))});
   child.stdout.on('data',chunk=>{
    output+=chunk;
    const match=output.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/);
    if(match){clearTimeout(timeout);resolve(match[0])}
   });
  });
  const health=await (await fetch(base+'/api/health')).json();
  assert.equal(health.dataDirectory,path.resolve(dir));
  const url=base+'/api/data';
  const hash=bytes=>'"'+crypto.createHash('sha256').update(bytes).digest('hex')+'"';
  const read=async()=>{const response=await fetch(url),body=await response.text();return {response,body,etag:response.headers.get('etag')}};
  const conditional=async(rev)=>fetch(url,{cache:'no-store',headers:{'If-None-Match':rev}});
  const expectUnchanged=async(rev)=>{const response=await conditional(rev);assert.equal(response.status,304);assert.equal(response.headers.get('etag'),rev);assert.equal(await response.text(),'')};
  let get=await fetch(url);assert.equal(await get.json(),null);let revision=get.headers.get('etag');assert.equal(revision,'"empty"');
  await expectUnchanged(revision);
  const original={countries:[{id:'test',name:'测试国家',code:'TT',region:'测试',schools:[]}],accounts:[{id:'account-fixture',label:'测试账号',username:' synthetic.user ',password:' Fictional password ',url:'https://example.test/login',note:'Synthetic API fixture',highlight:'sky'}],version:3};
  const put=async(data,rev)=>fetch(url,{method:'PUT',headers:{'Content-Type':'application/json','If-Match':rev},body:JSON.stringify(data)});
  let write=await put(original,revision);assert.equal(write.status,200);let next=write.headers.get('etag');assert.notEqual(next,revision);
  assert.equal((await put({countries:[]},revision)).status,409);
  let snapshot=await read();assert.deepEqual(JSON.parse(snapshot.body),original);assert.equal(snapshot.etag,hash(Buffer.from(snapshot.body)));assert.equal(snapshot.etag,next);
  await expectUnchanged(next);
  assert.equal((await conditional('"outdated"')).status,200);
  assert.equal((await conditional('W/'+next)).status,304);
  assert.equal((await conditional('"outdated", '+next)).status,304);
  const changed={...original,screen:'home'};write=await put(changed,next);assert.equal(write.status,200);
  assert.equal(write.headers.get('etag'),hash(fs.readFileSync(path.join(dir,'data.json'))));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'data.json.bak'),'utf8')),original);
  assert.equal(fs.existsSync(path.join(dir,'data.json.tmp')),false);
  assert.equal((await put({invalid:true},write.headers.get('etag'))).status,400);
  const [desktop,browser]=await Promise.all([fetch(url).then(r=>r.json()),fetch(url).then(r=>r.json())]);assert.deepEqual(desktop,browser);assert.deepEqual(browser,changed);

  // External tools can preserve file size and modification time. Revisions must still change.
  const file=path.join(dir,'data.json'),before=fs.statSync(file),external={...changed,screen:'list'};
  const externalBytes=JSON.stringify(external,null,2);assert.equal(Buffer.byteLength(externalBytes),before.size);
  fs.writeFileSync(file,externalBytes);fs.utimesSync(file,before.atime,before.mtime);
  assert.ok(Math.abs(fs.statSync(file).mtimeMs-before.mtimeMs)<1);
  const externalResponse=await conditional(write.headers.get('etag'));assert.equal(externalResponse.status,200);assert.deepEqual(await externalResponse.json(),external);
  const externalRevision=externalResponse.headers.get('etag');assert.equal(externalRevision,hash(Buffer.from(externalBytes)));
  assert.equal((await put(changed,write.headers.get('etag'))).status,409);await expectUnchanged(externalRevision);

  const contenders=[{...external,writer:'desktop'},{...external,writer:'browser'}];
  const results=await Promise.all(contenders.map(data=>put(data,externalRevision)));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const winner=results.findIndex(result=>result.status===200),saved=fs.readFileSync(file);
  assert.deepEqual(JSON.parse(saved),contenders[winner]);assert.equal(results[winner].headers.get('etag'),hash(saved));
  assert.equal(fs.readFileSync(path.join(dir,'data.json.bak'),'utf8'),externalBytes);
  assert.equal(fs.existsSync(path.join(dir,'data.json.tmp')),false);

  // Missing files retain the original null/empty-revision contract; zero-byte files are not cached as null.
  fs.unlinkSync(file);snapshot=await read();assert.equal(snapshot.body,'null');assert.equal(snapshot.etag,'"empty"');await expectUnchanged(snapshot.etag);
  assert.equal((await put(original,results[winner].headers.get('etag'))).status,409);
  fs.writeFileSync(file,'');snapshot=await read();assert.equal(snapshot.body,'');assert.equal(snapshot.etag,hash(Buffer.alloc(0)));await expectUnchanged(snapshot.etag);
 }finally{
  if(child.pid && child.exitCode===null && child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 }
});
