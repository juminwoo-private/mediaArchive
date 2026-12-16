const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");
const shared = modules()("lib/person-collection-shared.ts");
const config = { enabled:true, query:"오마이걸 아린", since:"2024-01-01", exclude:"리액션, AI 커버", limit:10, interval:6, reviewOnly:false };
const start = "2023-12-31T15:00:00.000Z";
const video = (id, title="오마이걸 아린 직캠", publishedAt=start) => ({
  id, snippet:{title, publishedAt, description:"", channelTitle:"test"}, contentDetails:{duration:"PT3M42S"},
});

test("기준일은 한국 자정부터 포함하며 잘못된 날짜와 설정을 거부한다", () => {
  assert.equal(new Date(shared.startOfDay(config.since)).toISOString(), start);
  for (const change of [{since:""},{since:"2024-02-30"},{since:"2999-01-01"},{limit:0},{interval:1},{query:" "}]) {
    assert.throws(() => shared.parseCollectionConfig({...config,...change}));
  }
  assert.equal(shared.classify(config, "오마이걸 아린", "", "아린"), "auto");
  assert.equal(shared.classify(config, "아린", "", "아린"), "review");
  assert.equal(shared.classify(config, "오마이걸 아린 AI커버", "", "아린"), "skip");
});

test("그룹 별칭을 대체 검색하고 공식 방송에만 짧은 이름을 허용한다", () => {
  const itzy={...config,query:"잇지",stage:{tracks:"",shows:["kbs"]}};
  assert.equal(shared.collectionQuery(itzy,"잇지"),"잇지|ITZY|있지");
  for(const artist of ["있지","잇지","ITZY","Itzy (있지)"]) {
    const title=artist+" - MOTTO [Music Bank]";
    assert.equal(shared.classify(itzy,title,"","잇지",true),"auto");
    assert.equal(shared.classify(itzy,title,"","잇지"),"review");
  }
  assert.equal(shared.classify(itzy,"맛있지 - 신곡 [Music Bank]","ITZY","잇지",true),"skip");
  assert.equal(shared.classify(itzy,"ITZY 리액션 [Music Bank]","","잇지",true),"skip");
  assert.equal(shared.classify({...config,query:"아이브"},"LIVE - 타 그룹 [Music Bank]","","아이브",true),"skip");
  assert.equal(shared.classify({...config,query:"르세라핌"},"LE SSERAFIM - 신곡","","르세라핌",true),"auto");
  assert.equal(shared.collectionQuery({...itzy,aliases:""},"잇지"),"잇지");
  assert.equal(shared.searchChanged(itzy,{...itzy,aliases:""}),true);
  const custom=shared.parseCollectionConfig({...config,aliases:"ARIN, arin, 아리니"});
  assert.equal(custom.aliases,"ARIN, 아리니");
  assert.equal(shared.collectionQuery(custom,"아린"),"아린|ARIN|아리니 오마이걸");
  assert.equal(shared.classify(custom,"오마이걸 ARIN - 곡명","","아린",true),"auto");
  assert.equal(shared.classify(custom,"ARIN - 곡명","","아린",true),"review");
  for(const aliases of ["a|b","---",123,"A".repeat(61)]) {
    assert.throws(()=>shared.parseCollectionConfig({...config,aliases}));
  }
});

test("영상 유형은 기존 규칙에서 전체이며 짧은 일반 영상과 쇼츠를 분리한다", async t => {
  assert.equal(shared.parseCollectionConfig(config).format, "all");
  assert.throws(() => shared.parseCollectionConfig({...config, format:"other"}));
  const { filterCollectionFormat } = modules()("lib/person-collection.ts");
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({url, options});
    if (url.endsWith("aaaaaaaaaaa")) return new Response(null, {headers:{"content-type":"text/html; charset=utf-8"}});
    if (url.endsWith("bbbbbbbbbbb")) return new Response(null, {status:303, headers:{location:"/watch?v=bbbbbbbbbbb"}});
    return new Response(null, {status:429});
  };
  const items = ["aaaaaaaaaaa","bbbbbbbbbbb","ccccccccccc","ddddddddddd"].map((id,i) => ({
    id, duration:[180,25,181,50][i], reason:""
  }));
  assert.deepEqual(await filterCollectionFormat(items,"all"),items);
  assert.equal(calls.length,0);
  const shorts = await filterCollectionFormat(items,"shorts");
  assert.deepEqual(shorts.map(item=>item.id),["aaaaaaaaaaa"]);
  const exclusions = [];
  const regular = await filterCollectionFormat(items,"video",exclusions);
  assert.deepEqual(regular.map(item=>item.id),["bbbbbbbbbbb","ccccccccccc"]);
  assert.deepEqual(exclusions.map(entry => [entry.reason,entry.video.id]), [["shorts","aaaaaaaaaaa"],["unknownFormat","ddddddddddd"]]);
  assert.equal(calls.length,6);
  assert.ok(calls.every(call => call.options.method === "HEAD" && call.options.redirect === "manual"));
});

test("음악방송 필터는 지정한 채널과 곡의 본무대만 허용한다", async () => {
  const stage = { tracks: "Magnetic, Tick-Tack, I AM", shows: shared.showIds };
  assert.equal(shared.searchChanged(config, {...config, stage}), true);
  assert.equal(shared.searchChanged({...config,stage}, {...config,stage:{...stage,shows:["kbs"]}}), true);
  const long = Array(26).fill("12345678");
  for (const tracks of [long.join(","),long.join(", ")]) {
    const saved=shared.parseCollectionConfig({...config,stage:{tracks,shows:["kbs"]}});
    assert.equal(saved.stage.tracks,long.join(","));
    assert.deepEqual(shared.parseCollectionConfig(saved),saved);
  }
  assert.throws(()=>shared.parseCollectionConfig({...config,stage:{tracks:"x".repeat(241),shows:["kbs"]}}));
  const allSongs = { tracks:"", shows:["sbs"] };
  for (const tracks of ["", "  ", undefined]) {
    assert.deepEqual(shared.parseCollectionConfig({...config,stage:{tracks,shows:["sbs"]}}).stage, allSongs);
  }
  assert.throws(() => shared.parseCollectionConfig({...config,stage:{tracks:",",shows:["sbs"]}}));
  assert.throws(() => shared.parseCollectionConfig({...config,stage:{tracks:"",shows:[]}}));
  assert.throws(() => shared.parseCollectionConfig({...config,stage:{tracks:"Magnetic",shows:["x"]}}));
  assert.throws(() => shared.parseCollectionConfig({...config,stage:{tracks:"Magnetic",shows:[]}}));
  const handles = ["@KBSKpop","@MBCkpop","@SBSKPOP","@Mnet","@ALLTHEKPOP","@fake"];
  const { matchBroadcasts } = modules({"./discovery": {youtubeRequest:async(resource,params)=>{
    assert.equal(resource,"channels");
    return {items:params.id.split(",").map(id=>({id,snippet:{customUrl:handles[Number(id)]}}))};
  }}})("lib/broadcast-stages.ts");
  const input = [
    ["아일릿 - Magnetic [Music Bank]",0],["아일릿 - Tick Tack | Show! MusicCore",1],
    ["아일릿 - Magnetic #인기가요",2],["아일릿 - Magnetic #엠카운트다운",3],
    ["아일릿 - Magnetic | 쇼! 챔피언",4],["아일릿 - Magnetic [Music Bank]",5],
    ["아일릿 - Magnetic [Music Bank] 직캠",0],["아일릿 - Magnetic [Music Bank] interview",0],
    ["아일릿 - Magnetic [Music Bank] 티저",0],["아일릿 - Magnetic 뮤직뱅크",1],
    ["아일릿 - 다른 곡 인기가요",2],["아일릿 IAMX 엠카운트다운",3],
    ["아일릿 1위 후보 발표 [뮤직뱅크]",0],["아일릿 1위 수상소감 [뮤직뱅크]",0],
    ["아일릿 - Magnetic KPOP Dance Cover [Music Bank]",0],
    ["체포하겠어 - 아일릿 (ILLIT) | SBS 261206 방송",2],["체포하겠어 - 아일릿 (ILLIT) | SBS 261206 방송",5],
    ["아일릿 체포하겠어 #인기가요끝나면매점가요2 EP.24 #ILLIT",2],
  ].map(([title,id],i)=>({id:i+"",snippet:{title,channelId:String(id),channelTitle:"KBS Kpop"}}));
  assert.deepEqual([...(await matchBroadcasts(allSongs,input))],[["2",shared.musicShows.sbs],["10",shared.musicShows.sbs],["15",shared.musicShows.sbs]]);
  assert.deepEqual([...(await matchBroadcasts({...allSongs,shows:["kbs"]},input)).keys()],["0"]);
  assert.deepEqual([...(await matchBroadcasts(stage,input)).keys()],["0","1","2","3","4"]);
  assert.deepEqual([...(await matchBroadcasts({...stage,shows:["mbc"]},input)).keys()],["1"]);
});

test("추가한 여섯 방송은 공식 업로더와 프로그램명, 곡명 및 무대 유형을 확인한다", async () => {
  const { matchBroadcasts,hasPerformanceTitle }=modules({"./discovery":{youtubeRequest:async()=>assert.fail("채널 ID로 확인 가능")}})("lib/broadcast-stages.ts");
  assert.deepEqual(shared.showGroups.flatMap(group=>group.ids),shared.showIds);
  const original=["kbs","mbc","sbs","mnet","champion"];
  assert.deepEqual(shared.parseCollectionConfig({...config,stage:{tracks:"",shows:original}}).stage.shows,original);
  const legend="UCR5cyf8hncN_AaQPfmvmlgA",kbs="UCeLPm9yH_a_QH8n6445G-Ow";
  const rows=[
    ["theShow","UCoRXPcv8XK5fAplLbk9PTww","NEON – A2O LITE [THE SHOW] 261020 방송"],
    ["simply","UC_6zPf4uuteHFFctnQtEaXQ","ONEWE (원위) ‘Scenario’ | Simply K-Pop EP.22"],
    ["seasons",kbs,"폴킴 - My Only One [더 시즌즈-성시경의 고막남친] | KBS 방송"],
    ["openConcert",legend,"ITZY - THATS A NO NO [열린 음악회/Open Concert] | KBS 260614 방송"],
    ["musicStage",legend,"금잔디 - 수은등(김연자) [가요무대/Music Stage] | KBS 261207 방송"],
    ["space","UCl_tB4AqPkkxuYcJQHz6dMw","실리카겔 - 새 노래ㅣEBS 스페이스 공감ㅣ#1729화"],
  ];
  const input=rows.map(([id,channelId,title])=>({id,snippet:{channelId,title}}));
  const shows=rows.map(row=>row[0]);
  const filter={tracks:"",shows};
  const invalid=[
    ["[THE SHOW CHOICE] NEON - A2O LITE",0],["[세로] 폴킴 - 노래 [더 시즌즈]",2],
    ["폴킴의 일상 [더 시즌즈 - 성시경의 고막남친]",2],["폴킴 - 노래 토크 [The Seasons]",2],
    ["실리카겔 - 라이브 플레이리스트 | 스페이스 공감",5],["더 쇼 직캠",0],
  ].map(([title,i])=>({id:title,snippet:{channelId:rows[i][1],title}}));
  const impostors=input.map(({id,snippet})=>({id:id+"fake",snippet:{...snippet,channelId:"fake"}}));
  assert.deepEqual([...(await matchBroadcasts(filter,[...input,...invalid,...impostors])).keys()],shows);
  assert.equal(hasPerformanceTitle(rows[1][2]),true);
  assert.deepEqual([...(await matchBroadcasts({tracks:"Scenario",shows},input)).keys()],["simply"]);
  assert.deepEqual([...(await matchBroadcasts({tracks:"",shows:["openConcert"]},input)).keys()],["openConcert"]);
});

test("검색 한도는 태평양 시간의 다음 자정에 재개한다", () => {
  const { nextQuotaReset }=modules()("lib/discovery-quota.ts");
  for (const [now,expected] of [
    ["2026-12-12T07:59:59Z","2026-12-12T08:00:00Z"],
    ["2026-06-12T07:00:00Z","2026-06-13T07:00:00Z"],
    ["2026-03-08T12:00:00Z","2026-03-09T07:00:00Z"],
    ["2026-11-01T12:00:00Z","2026-11-02T08:00:00Z"],
  ]) assert.equal(nextQuotaReset(new Date(now)),Date.parse(expected));
});

test("개발 서버의 이전 수집 타이머를 교체하고 최신 작업만 유지한다", t => {
  const old=setTimeout(()=>{},60000);
  global.personCollectionTimer=old;
  t.after(()=>{
    clearTimeout(old);
    clearTimeout(global.personCollectionTimer);
    delete global.personCollectionTimer;
    delete global.collectionWorker;
    delete global.collectionSchedule;
  });
  const first=modules()("lib/person-collection.ts");
  first.startPersonCollection();
  const active=global.personCollectionTimer;
  assert.notEqual(active,old);
  const updated=modules()("lib/person-collection.ts");
  updated.startPersonCollection();
  assert.equal(global.personCollectionTimer,active);
  assert.equal(global.collectionWorker,updated.runCollection);
  updated.startPersonCollection(true);
  assert.notEqual(global.personCollectionTimer,active);
});

test("수집 권한과 기간 조회, 페이지 재개, 영구 제외 및 승인", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"person-collection-"));
  const db = new PrismaClient({datasources:{db:{url:"file:"+path.join(dir,"test.db").replaceAll("\\","/")}}});
  const oldFetch = global.fetch;
  const previous = {...process.env};
  t.after(async () => {
    global.fetch = oldFetch;
    for (const key of ["YOUTUBE_API_KEY","YOUTUBE_FREE_DAILY_LIMIT"]) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key]=previous[key];
    }
    await db.$disconnect(); fs.rmSync(dir,{recursive:true,force:true});
  });
  process.env.YOUTUBE_API_KEY="mock-only";
  process.env.YOUTUBE_FREE_DAILY_LIMIT="100";
  const sql = execFileSync(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","diff","--from-empty","--to-schema-datamodel",path.join(root,"prisma/schema.prisma"),"--script"],{encoding:"utf8"});
  for(const statement of sql.split(";").map(s=>s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  const owner = await db.user.create({data:{username:"test",role:"ADMIN",password:"test"}});
  const person = await db.person.create({data:{name:"아린"}});
  const id = person.id;
  const videos = [video("aaaaaaaaaaa"),video("bbbbbbbbbbb","오마이걸 아린","2023-12-31T14:59:59.999Z"),
    video("ccccccccccc","오마이걸 아린 리액션"),video("ddddddddddd","아린"),video("eeeeeeeeeee"),video("fffffffffff")];
  await db.media.create({data:{filePath:"",type:"VIDEO",title:"old",sourceUrl:"https://youtu.be/eeeeeeeeeee?t=123",deletedAt:new Date()}});
  const calls=[];
  let rechecks=0;
  let token="page2", fail=false;
  global.fetch=async input=>{
    const url=new URL(input);
    assert.equal(url.hostname,"www.googleapis.com");
    if(url.pathname.endsWith("/search")){
      calls.push(url.searchParams);
      if(fail) throw new Error("offline");
      return Response.json({items:videos.map(v=>({id:{videoId:v.id}})),nextPageToken:token});
    }
    if(url.pathname.endsWith("/channels")) return Response.json({items:[{id:"channel",snippet:{customUrl:"@KBSKpop"}}]});
    assert.ok(url.pathname.endsWith("/videos"));
    if (url.searchParams.get("part").includes("status")) {
      rechecks++;
      const items=["kkkkkkkkkkk","lllllllllll"].map((id,index)=>({
        ...video(id),snippet:{...video(id,"오마이걸 아린 - 추가 무대 [Music Bank]").snippet,channelId:"channel"},
        status:{privacyStatus:"public",embeddable:index===0},
      }));
      return Response.json({items});
    }
    return Response.json({items:videos});
  };
  let user = null;
  const load=modules({"@/lib/prisma":{prisma:db},"@/lib/api-auth":{
    getSessionUser:async()=>user,isAdmin:u=>u?.role==="ADMIN",unauthorized:()=>new Response(null,{status:401}),forbidden:()=>new Response(null,{status:403}),
  }});
  t.after(() => { clearTimeout(global.personCollectionTimer); delete global.personCollectionTimer; delete global.collectionWorker; });
  const collect=load("lib/person-collection.ts");
  // Drive the queue explicitly to keep this integration test deterministic.
  t.mock.method(collect,"startPersonCollection",()=>{});
  const api=load("app/api/manage/person-collection/route.ts");
  const post=(action,values={})=>api.POST(new Request("http://localhost/api/manage/person-collection",{method:"POST",body:JSON.stringify({personId:id,action,...values})}));
  assert.equal((await post("run")).status,401);
  user={role:"USER"};
  assert.equal((await post("save",{config})).status,403);
  user=owner;
  assert.equal((await post("create",{name:" 아린 "})).status,409);
  const created = await post("create",{name:"테스트 인물"}).then(r=>r.json());
  assert.equal(created.count,0);
  assert.ok(created.id);
  assert.equal((await post("save",{config:{...config,since:""}})).status,400);
  assert.equal((await post("save",{config:{...config,limit:1}})).status,200);
  await collect.runCollection(id);
  assert.equal(calls[0].get("order"),"date");
  assert.equal(calls[0].get("publishedAfter"),"2023-12-31T14:59:59.000Z");
  const status=await collect.collectionStatus(id);
  assert.equal(status.registered,1,status.note);
  assert.equal(status.waiting,2);
  assert.deepEqual(status.progress,{countFrom:undefined,pages:1,scanned:6,added:1,more:true});
  assert.equal(status.quota.used,1);
  assert.ok(Math.abs(Date.parse(status.nextAt)-Date.parse(status.lastAt)-3000)<1000);
  assert.equal((await post("overview").then(r=>r.json()))[0].waiting,2);
  const media=await db.media.findFirst({where:{personId:id}});
  assert.equal(media.durationSec,222);
  assert.equal(media.recordedAt.toISOString(),start);
  assert.equal(media.filePath,"");
  assert.equal(media.userId,owner.id);
  await db.media.delete({where:{id:media.id}});
  const firstReport = status.reports[0];
  assert.equal(firstReport.state, "running");
  assert.deepEqual(firstReport.exclusions, { date: 1, keyword: 1, duplicate: 1 });
  const recordLookups = calls.length;
  user = { role: "USER" };
  assert.equal((await post("excluded", { reportId: firstReport.id, reason: "keyword" })).status, 403);
  user = owner;
  const keyword = await post("excluded", { reportId: firstReport.id, reason: "keyword" }).then(r => r.json());
  assert.deepEqual(keyword.videos.map(v => v.id), ["ccccccccccc"]);
  assert.equal(keyword.videos[0].recoverable, true);
  const isolated = await post("excluded", { personId: created.id, reportId: firstReport.id, reason: "keyword" }).then(r => r.json());
  assert.deepEqual(isolated.videos, []);
  const recovered = await post("recoverExcluded", { reportId: firstReport.id, reason: "keyword", videoId: "ccccccccccc" }).then(r => r.json());
  assert.ok(recovered.pending.some(v => v.id === "ccccccccccc" && v.override));
  const filteredRows = await post("status", { reviewChannel: keyword.videos[0].channel, reviewReason: "제외 해제 · 재검토" }).then(r => r.json());
  assert.deepEqual(filteredRows.pending.map(v => v.id), ["ccccccccccc"]);
  const batch = await post("ignore", { videoIds: ["ddddddddddd", "ccccccccccc", "ccccccccccc", "bbbbbbbbbbb"] }).then(r => r.json());
  assert.match(batch.notice, /제외 2개.*이미 처리 1개/);
  assert.equal(batch.waiting, 1);
  const undone = await post("undoIgnore", { undoToken: batch.undoToken }).then(r => r.json());
  assert.equal(undone.waiting, 3);
  await post("ignore", { videoIds: ["ddddddddddd", "ccccccccccc"] });
  await db.$executeRaw`DELETE FROM PersonCollectionItem WHERE personId=${id} AND videoId='ccccccccccc'`;
  assert.equal(calls.length, recordLookups);
  const approved = await post("approve", { videoIds: ["fffffffffff", "bbbbbbbbbbb"] }).then(r => r.json());
  assert.match(approved.notice, /등록 1개.*이미 처리 1개/);
  await post("approve",{videoId:"fffffffffff"});
  token=undefined;
  fail=true;
  await post("run");
  fail=false;
  await post("run");
  assert.equal(calls[1].get("pageToken"),"page2");
  assert.equal(calls[2].get("pageToken"),"page2");
  assert.equal(calls[2].get("publishedBefore"),calls[0].get("publishedBefore"));
  const done=await collect.collectionStatus(id);
  assert.equal(done.progress.pages,2);
  assert.equal(done.progress.scanned,12);
  assert.equal(done.reports[0].id, firstReport.id);
  assert.equal(done.reports[0].state, "completed");
  assert.equal(done.reports[0].scanned, 12);
  assert.deepEqual(done.reports[0].exclusions, { date: 2, keyword: 2, duplicate: 4, ignored: 1 });
  assert.equal(done.progress.more,false);
  assert.ok(Math.abs(Date.parse(done.nextAt)-Date.parse(done.lastAt)-6*3600_000)<1000);
  assert.equal((await collect.collectionStatus(id)).waiting,0);
  assert.equal(await db.media.count({where:{personId:id}}),1);
  await post("run");
  assert.equal(calls[3].has("pageToken"),false);
  assert.ok(calls[3].get("publishedAfter")>start);
  const pause = await post("pause",{config:{...config,query:"stale"}}).then(r=>r.json());
  assert.equal(pause.config.enabled,false);
  assert.equal(pause.config.query,config.query);
  const edited = {...pause.config, format:"video", limit:20, since:"2023-12-20", stage:{tracks:"Dun Dun Dance",shows:["kbs","mbc"]}};
  const receipt = await post("save",{config:edited}).then(r=>r.json());
  assert.match(receipt.notice,/설정 저장 완료.*일시 정지 유지/);
  assert.equal(receipt.nextAt,null);
  assert.deepEqual((await post("status").then(r=>r.json())).config,edited);
  assert.equal(await collect.runCollection(id,true),false);
  const resumed = await post("resume",{config}).then(r=>r.json());
  assert.deepEqual(resumed.config,{...edited,enabled:true});
  assert.ok(resumed.nextAt);
  assert.equal(calls.length,4);
  await post("save",{config:{...config,since:"2023-12-01"}});
  await post("run");
  assert.equal(calls[4].get("publishedAfter"),"2023-11-30T14:59:59.000Z");
  assert.equal(await db.media.count({where:{personId:id}}),2);
  await post("save",{config:{...config,since:"2023-12-01",format:"shorts"}});
  await post("run");
  assert.equal(calls[5].get("videoDuration"), "short");
  assert.equal(calls[5].get("publishedAfter"), "2023-11-30T14:59:59.000Z");
  assert.equal((await collect.collectionStatus(id)).config.format,"shorts");
  videos.push({...video("ggggggggggg"),snippet:{...video("ggggggggggg","오마이걸 아린 - Dun Dun Dance [Music Bank]").snippet,channelId:"channel"}});
  await post("save",{config:{...config,stage:{tracks:"Dun Dun Dance",shows:["kbs"]}}});
  await post("run");
  assert.equal(calls[6].get("q"),"오마이걸 아린 Dun Dun Dance");
  const savedStage=await db.media.findFirst({where:{sourceUrl:{contains:"ggggggggggg"}}});
  assert.equal(savedStage.memo,"음악방송 · KBS 뮤직뱅크 · Dun Dun Dance");
  videos.push({...video("hhhhhhhhhhh"),snippet:{...video("hhhhhhhhhhh","오마이걸 아린 - 다른 곡 [Music Bank]").snippet,channelId:"channel"}});
  await post("save",{config:{...config,stage:{tracks:"",shows:["kbs"]}}});
  assert.equal((await collect.collectionStatus(id)).config.stage.tracks,"");
  await post("run");
  assert.equal(calls[7].get("q"),"오마이걸 아린");
  const otherStage=await db.media.findFirst({where:{sourceUrl:{contains:"hhhhhhhhhhh"}}});
  assert.equal(otherStage.memo,"음악방송 · KBS 뮤직뱅크");
  await post("save",{config:{...config,format:"video",stage:{tracks:"",shows:["kbs"]}}});
  for(const key of ["kkkkkkkkkkk","lllllllllll"]) {
    const cached=JSON.stringify({title:"오마이걸 아린 - 추가 무대 [Music Bank]",publishedAt:start});
    await db.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
      VALUES(${id},${key},'cleared',${cached},'2026-01-01')`;
  }
  const stalePayload = JSON.stringify({title:"ILLIT 아일릿 KPOP Dance Cover",duration:24,reason:"일일 자동 등록 수 초과"});
  await db.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
    VALUES(${id},'iiiiiiiiiii','review',${stalePayload},'2026-01-01'),(${id},'jjjjjjjjjjj','cleared',${stalePayload},'2026-01-01')`;
  assert.equal((await collect.collectionStatus(id)).waiting,0);
  assert.equal((await collect.collectionOverview()).find(row=>row.id===id).waiting,0);
  assert.equal(await collect.restoreCleared(id),0);
  assert.equal(await collect.decideCandidate(id,"iiiiiiiiiii",true,owner.id),"missing");
  videos.push({...video("iiiiiiiiiii"),snippet:{...video("iiiiiiiiiii","오마이걸 아린 [Music Bank]").snippet,channelId:"channel"}});
  await post("run");
  const checked=await collect.collectionStatus(id);
  assert.equal(rechecks,1);
  assert.equal(await db.media.count({where:{sourceUrl:{contains:"kkkkkkkkkkk"}}}),1);
  assert.equal(await db.media.count({where:{sourceUrl:{contains:"lllllllllll"}}}),0);
  await post("run");
  assert.equal(rechecks,1);
  assert.equal(checked.waiting,1,checked.note);
  assert.equal(checked.pending[0].reason,"무대 여부 확인 필요");
  assert.equal(checked.pending[0].format,"video");
  assert.equal(checked.pending[0].stage,"KBS 뮤직뱅크");
  await post("ignore",{videoId:"iiiiiiiiiii"});
  await db.$executeRaw`DELETE FROM PersonCollectionItem WHERE videoId IN ('iiiiiiiiiii','jjjjjjjjjjj','lllllllllll')`;
  await post("save",{config});
  // Manual and scheduled searches share the entire budget, including the last request.
  const quota = load("lib/discovery-quota.ts");
  await db.$executeRaw`UPDATE ApiQuotaUsage SET used=98 WHERE provider='youtube'`;
  await quota.reserveDiscoveryQuota("youtube");
  token="after-quota";
  const before = calls.length;
  await post("run");
  assert.equal(calls.length, before + 1);
  assert.equal((await quota.discoveryQuota()).youtube.used, 100);
  const lastPage=await collect.collectionStatus(id);
  assert.equal(Date.parse(lastPage.nextAt),quota.nextQuotaReset());
  assert.equal(lastPage.progress.more,true);
  token=undefined;
  await post("run");
  assert.equal(calls.length, before + 1);
  const exhausted=await collect.collectionStatus(id);
  assert.match(exhausted.note, /일일 한도/);
  assert.equal(Date.parse(exhausted.nextAt),quota.nextQuotaReset());
  assert.equal(exhausted.quota.available,false);
  await assert.rejects(quota.reserveDiscoveryQuota("youtube"), /일일 한도/);
  await db.$executeRaw`UPDATE ApiQuotaUsage SET used=0 WHERE provider='youtube'`;
  await db.$executeRaw`UPDATE PersonCollectionRule SET nextAt='2020-01-01' WHERE personId=${id}`;
  await collect.runCollection(id);
  assert.equal(calls.at(-1).get("pageToken"),"after-quota");
  assert.equal((await collect.collectionStatus(id)).progress.more,false);
  // Bulk dismissal covers all 426 reviews, not just the first 30 rendered.
  await collect.saveCollection(created.id,owner.id,{...config,enabled:false});
  await db.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
    VALUES(${created.id},'otherperson','review','{}','2026-01-01')`;
  await db.$executeRaw`WITH RECURSIVE candidates(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM candidates WHERE n<426)
    INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
    SELECT ${id},printf('%011d',n),'review','{}','2026-01-01' FROM candidates`;
  await db.$executeRaw`UPDATE PersonCollectionItem SET payload='{"title":"원하는 무대","channel":"MBC"}'
    WHERE personId=${id} AND videoId='00000000426'`;
  const queue=await collect.collectionStatus(id);
  assert.equal(queue.pending.length,30);
  assert.equal(queue.waiting,426);
  assert.equal((await post("clearReviews")).status,400);
  user={role:"USER"};
  assert.equal((await post("clearReviews",{reviewVersion:queue.reviewVersion})).status,403);
  user=owner;
  await db.$executeRaw`UPDATE PersonCollectionItem SET videoId='replacement' WHERE personId=${id} AND videoId='00000000001'`;
  const stale=await post("clearReviews",{reviewVersion:queue.reviewVersion}).then(r=>r.json());
  assert.equal(stale.waiting,426);
  assert.match(stale.notice,/삭제하지 않았습니다/);
  const cleared=await post("clearReviews",{reviewVersion:stale.reviewVersion}).then(r=>r.json());
  assert.equal(cleared.waiting,0);
  assert.match(cleared.notice,/426개/);
  assert.equal(cleared.registered,queue.registered);
  assert.equal((await collect.collectionStatus(created.id)).waiting,1);
  assert.ok(await db.media.findUnique({where:{id:savedStage.id}}));
  const [excluded]=await db.$queryRaw`SELECT COUNT(*) AS n FROM PersonCollectionItem WHERE personId=${id} AND status='ignored' AND json_extract(payload,'$.undoToken') IS NOT NULL`;
  assert.equal(Number(excluded.n),1);
  assert.equal(cleared.cleared,426);
  const restored=await post("restoreCleared").then(r=>r.json());
  assert.equal(restored.waiting,426);
  assert.equal(restored.cleared,0);
  assert.equal(restored.ignored,1);
  const filtered=await post("status",{reviewQuery:"원하는"}).then(r=>r.json());
  assert.equal(filtered.pending.length,1);
  assert.equal(filtered.pending[0].channel,"MBC");
  assert.equal((await post("clearReviews",{reviewVersion:restored.reviewVersion,reviewQuery:"원하는"})).status,400);
  await post("clearReviews",{reviewVersion:restored.reviewVersion});
  await post("save",{config:{...config,enabled:false}});
  const conflict=await post("releaseExclusions",{expected:2}).then(r=>r.json());
  assert.equal(conflict.ignored,1);
  const released=await post("releaseExclusions",{expected:1}).then(r=>r.json());
  assert.equal(released.ignored,0);
  assert.equal(released.nextAt,null);
  assert.equal(released.config.enabled,false);
  assert.equal(calls.length,before+2);
  await db.$executeRaw`UPDATE ApiQuotaUsage SET used=0 WHERE provider='youtube'`;
  await post("save",{config});
  videos[3] = video("ddddddddddd");
  videos.push(video("00000000426","오마이걸 아린"));
  await post("run");
  const rescanned=await collect.collectionStatus(id);
  assert.equal(calls.at(-1).get("publishedAfter"),"2023-12-31T14:59:59.000Z");
  assert.ok(rescanned.pending.some(v=>v.id==="ddddddddddd" && v.reason.includes("재검토")));
  assert.equal(rescanned.cleared,425);
  assert.ok(await db.media.findFirst({where:{sourceUrl:{contains:"00000000426"}}}));
  // A paused legacy rule has already searched the misspelling. Expand the query
  // at resume, retaining the same person and subsequent page tokens.
  await db.person.update({where:{id:created.id},data:{name:"잇지"}});
  const itzy={...config,query:"잇지",format:"video",enabled:false,stage:{tracks:"",shows:["kbs"]}};
  await collect.saveCollection(created.id,owner.id,itzy);
  const oldCursor=JSON.stringify({filterVersion:2,from:Date.now()-86400000,token:"old-search"});
  await db.$executeRaw`UPDATE PersonCollectionRule SET cursor=${oldCursor} WHERE personId=${created.id}`;
  assert.equal(await collect.runCollection(created.id,true),false);
  await collect.setCollectionEnabled(created.id,owner.id,true);
  videos.push({...video("zzzzzzzzzzz"),snippet:{...video("zzzzzzzzzzz","ITZY - MOTTO [Music Bank]").snippet,channelId:"channel"}});
  token="alias-page-2";
  await collect.runCollection(created.id);
  assert.equal(calls.at(-1).get("q"),"잇지|ITZY|있지");
  assert.equal(calls.at(-1).get("publishedAfter"),"2023-12-31T14:59:59.000Z");
  assert.equal(calls.at(-1).get("pageToken"),null);
  assert.equal((await collect.collectionStatus(created.id)).registered,1);
  token=undefined;
  await collect.runCollection(created.id,true);
  assert.equal(calls.at(-1).get("pageToken"),"alias-page-2");
  assert.equal(await db.media.count({where:{personId:created.id}}),1);
  await db.person.delete({where:{id:created.id}});
  await db.user.update({where:{id:owner.id},data:{role:"USER"}});
  assert.equal(await collect.runCollection(id,true),false);
  assert.equal((await collect.collectionStatus(id)).config.enabled,false);
  await db.person.delete({where:{id}});
  assert.deepEqual(await collect.collectionOverview(),[]);
});

test("YouTube 500건 상한에 도달하면 가장 오래된 날짜 이전으로 구간을 이어 기준일까지 검색한다", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "person-collection-window-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(dir, "test.db").replaceAll("\\", "/") } } });
  const oldFetch = global.fetch;
  const previous = { ...process.env };
  t.after(async () => {
    global.fetch = oldFetch;
    for (const key of ["YOUTUBE_API_KEY", "YOUTUBE_FREE_DAILY_LIMIT"]) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    clearTimeout(global.personCollectionTimer);
    delete global.personCollectionTimer;
    delete global.collectionWorker;
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.YOUTUBE_API_KEY = "mock-only";
  process.env.YOUTUBE_FREE_DAILY_LIMIT = "100";
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  const owner = await db.user.create({ data: { username: "admin", role: "ADMIN", password: "pw" } });
  const person = await db.person.create({ data: { name: "아일릿" } });

  const windowStart = Date.parse("2026-10-30T00:00:00.000Z");
  const windowEnd = Date.parse("2026-12-01T00:00:00.000Z");
  const filler = Array.from({ length: 400 }, (_, i) => {
    const id = String(i).padStart(11, "0");
    // 중간·마지막 페이지에 정렬 예외(옛 날짜)가 섞여 있어도 전체 구간을 건너뛰지 않아야 한다
    const ts = (i === 120 || i === 398)
      ? Date.parse("2026-04-28T00:00:00.000Z")
      : windowEnd - Math.floor((i * (windowEnd - windowStart)) / 399);
    return video(id, "무관한 영상", new Date(ts).toISOString());
  });
  const olderStage = video("oldstage001", "아일릿 - It's Me", "2026-06-06T12:00:00.000Z");
  const byId = new Map([...filler, olderStage].map(v => [v.id, v]));

  const searchCalls = [];
  global.fetch = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/search")) {
      searchCalls.push(url.searchParams);
      const before = Date.parse(url.searchParams.get("publishedBefore"));
      const after = Date.parse(url.searchParams.get("publishedAfter"));
      const token = url.searchParams.get("pageToken");
      if (before > Date.parse("2026-11-10T00:00:00.000Z")) {
        const pageIndex = token ? Number(token.replace("p", "")) : 0;
        const slice = filler.slice(pageIndex * 50, (pageIndex + 1) * 50);
        return Response.json({
          items: slice.map(v => ({ id: { videoId: v.id }, snippet: { publishedAt: v.snippet.publishedAt } })),
          nextPageToken: pageIndex < 7 ? `p${pageIndex + 1}` : undefined,
        });
      }
      const matching = [...filler, olderStage].filter(v => {
        const ts = Date.parse(v.snippet.publishedAt);
        return ts > after && ts < before;
      });
      return Response.json({
        items: matching.map(v => ({ id: { videoId: v.id }, snippet: { publishedAt: v.snippet.publishedAt } })),
      });
    }
    assert.ok(url.pathname.endsWith("/videos"));
    const ids = url.searchParams.get("id").split(",");
    return Response.json({ items: ids.map(id => byId.get(id)).filter(Boolean) });
  };

  const load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => owner, isAdmin: () => true },
  });
  const collect = load("lib/person-collection.ts");
  t.mock.method(collect, "startPersonCollection", () => {});

  await collect.saveCollection(person.id, owner.id, {
    enabled: true, query: "아일릿", since: "2026-04-26", exclude: "", limit: 50, interval: 6, reviewOnly: false,
  });

  // 1구간 8페이지(400건) 진행 — 마지막 페이지에 nextPageToken이 없어도 2026-04-26까지 아직 남았으므로 계속 이어져야 한다
  for (let p = 0; p < 8; p++) {
    assert.equal(await collect.runCollection(person.id, true), true);
  }
  const mid = await collect.collectionStatus(person.id);
  assert.equal(mid.progress.pages, 8);
  assert.equal(mid.progress.scanned, 400);
  assert.equal(mid.progress.more, true);
  assert.equal(mid.registered, 0);

  // 2구간: pageToken 없이 publishedBefore가 마지막 페이지 중앙값(10월 말~11월 초)으로 당겨져 2026-04-28 예외 영상에 속지 않고 2026-06-06 무대를 찾아야 한다
  assert.equal(await collect.runCollection(person.id, true), true);
  assert.equal(searchCalls[8].has("pageToken"), false);
  const shiftedBefore = Date.parse(searchCalls[8].get("publishedBefore"));
  assert.ok(shiftedBefore > Date.parse("2026-10-29T00:00:00.000Z"));
  assert.ok(shiftedBefore < Date.parse("2026-11-10T00:00:00.000Z"));
  const done = await collect.collectionStatus(person.id);
  assert.equal(done.progress.pages, 9);
  assert.ok(done.progress.scanned > 400 && done.progress.scanned <= 450);
  assert.equal(done.progress.more, false);
  assert.equal(done.registered, 1);

  // 다음 정기 실행의 publishedAfter는 2026-10-30이 아니라 원래 탐색 시작 시점(runUntil - 24h) 기준이어야 한다
  assert.equal(await collect.runCollection(person.id, true), true);
  assert.ok(Date.parse(searchCalls[9].get("publishedAfter")) > Date.parse("2026-11-01T00:00:00.000Z"));
});

test("음악방송 규칙은 YouTube 검색 한도 초과 시 yt-dlp 채널 조회로 자동 전환한다", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "person-collection-ytdlp-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(dir, "test.db").replaceAll("\\", "/") } } });
  const oldFetch = global.fetch;
  const previous = { ...process.env };
  t.after(async () => {
    global.fetch = oldFetch;
    for (const key of ["YOUTUBE_API_KEY", "YOUTUBE_FREE_DAILY_LIMIT"]) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    clearTimeout(global.personCollectionTimer);
    delete global.personCollectionTimer;
    delete global.collectionWorker;
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.YOUTUBE_API_KEY = "mock-only";
  process.env.YOUTUBE_FREE_DAILY_LIMIT = "100";
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  const owner = await db.user.create({ data: { username: "admin", role: "ADMIN", password: "pw" } });
  const person = await db.person.create({ data: { name: "아일릿" } });

  const stagesMod = modules()("lib/broadcast-stages.ts");
  const targets = stagesMod.broadcastChannelTargets(["kbs", "mbc"]);
  assert.deepEqual(targets.map(item => item.handle), ["kbskpop", "mbckpop"]);
  const offlineMatched = stagesMod.matchBroadcastsOffline(
    { tracks: "It's Me", shows: ["kbs", "mbc"] },
    [
      { id: "HKEwA_IhzN0", title: "It‘s Me - 아일릿 (ILLIT) [뮤직뱅크/Music Bank] | KBS 260501 방송", handle: "@KBSKpop" },
      { id: "fake0000001", title: "It‘s Me - 아일릿 (ILLIT) [뮤직뱅크/Music Bank]", handle: "@FakeChannel" },
    ],
  );
  assert.deepEqual([...offlineMatched.entries()], [["HKEwA_IhzN0", "KBS 뮤직뱅크 · It's Me"]]);

  const ytdlpCalls = [];
  let apiCalls = 0;
  global.fetch = async () => {
    apiCalls++;
    return Response.json({ items: [] });
  };

  const quota = modules({ "@/lib/prisma": { prisma: db } })("lib/discovery-quota.ts");
  const day = quota.quotaDay();
  await db.$executeRaw`INSERT INTO "ApiQuotaUsage" ("id","provider","day","used","blocked") VALUES (${`youtube:${day}`},'youtube',${day},100,false)`;

  const load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => owner, isAdmin: () => true },
    "./ytdlp-collection": {
      searchBroadcastChannelWithYtDlp: async ({ target }) => {
        ytdlpCalls.push(target.key);
        if (target.handle === "kbskpop") {
          return {
            scanned: 12,
            candidates: [{
              stage: "KBS 뮤직뱅크 · It's Me",
              stageFilter: { tracks: "It's Me", shows: ["kbs", "mbc"] },
              id: "HKEwA_IhzN0",
              title: "It‘s Me - 아일릿 (ILLIT) [뮤직뱅크/Music Bank] | KBS 260501 방송",
              channel: "KBS Kpop",
              publishedAt: "2026-05-01T10:00:00.000Z",
              duration: 166,
              reason: "",
            }],
          };
        }
        return { scanned: 8, candidates: [] };
      },
    },
  });
  const collect = load("lib/person-collection.ts");
  t.mock.method(collect, "startPersonCollection", () => {});

  await collect.saveCollection(person.id, owner.id, {
    enabled: true,
    query: "아일릿",
    since: "2026-04-26",
    exclude: "",
    limit: 50,
    interval: 6,
    reviewOnly: false,
    stage: { tracks: "It's Me", shows: ["kbs", "mbc"] },
  });

  // 1채널(@kbskpop): API 호출 없이 yt-dlp 채널 조회로 전환되어 무대 등록 + 다음 채널(3초 뒤) 대기
  assert.equal(await collect.runCollection(person.id, true), true);
  assert.equal(apiCalls, 0);
  assert.deepEqual(ytdlpCalls, ["handle:kbskpop"]);
  const mid = await collect.collectionStatus(person.id);
  assert.equal(mid.registered, 1);
  assert.equal(mid.progress.more, true);
  assert.match(mid.note, /yt-dlp 채널 조회 \(1\/2\)/);
  assert.ok(Math.abs(Date.parse(mid.nextAt) - Date.parse(mid.lastAt) - 3000) < 1000);

  // 2채널(@mbckpop): 마지막 채널까지 완료 후 정상 간격(6시간) 예약
  assert.equal(await collect.runCollection(person.id, true), true);
  assert.equal(apiCalls, 0);
  assert.deepEqual(ytdlpCalls, ["handle:kbskpop", "handle:mbckpop"]);
  const done = await collect.collectionStatus(person.id);
  assert.equal(done.progress.more, false);
  assert.equal(done.progress.scanned, 20);
  assert.match(done.note, /yt-dlp 채널 조회 \(2\/2\).*확인 완료/);
  assert.ok(Math.abs(Date.parse(done.nextAt) - Date.parse(done.lastAt) - 6 * 3600_000) < 1000);

  // 로컬 한도 여유(94/100)가 남아도 YouTube가 HTTP 429를 반환하면 즉시 차단 후 같은 실행에서 yt-dlp 채널 조회로 전환해야 한다
  await db.$executeRaw`UPDATE "ApiQuotaUsage" SET "used"=94,"blocked"=false WHERE "id"=${`youtube:${day}`}`;
  global.fetch = async () => {
    apiCalls++;
    return Response.json({ error: { message: "rate limit" } }, { status: 429 });
  };
  assert.equal(await collect.runCollection(person.id, true), true);
  assert.equal(apiCalls, 1);
  assert.equal((await quota.discoveryQuota()).youtube.available, false);
  assert.deepEqual(ytdlpCalls, ["handle:kbskpop", "handle:mbckpop", "handle:kbskpop"]);
  const recovered = await collect.collectionStatus(person.id);
  assert.match(recovered.note, /yt-dlp 채널 조회 \(1\/2\)/);
  assert.ok(Math.abs(Date.parse(recovered.nextAt) - Date.parse(recovered.lastAt) - 3000) < 1000);
});

test("시작일과 종료일 기간을 지정해 수집하면 해당 구간만 검색하고 완료 후 자동 중지한다", async t => {
  const parsed = shared.parseCollectionConfig({ ...config, since: "2026-04-26", until: "2026-06-30" });
  assert.equal(parsed.until, "2026-06-30");
  assert.equal(shared.searchChanged({ ...config, since: "2026-04-26" }, parsed), true);
  assert.equal(shared.searchChanged(parsed, { ...parsed, until: "2026-07-01" }), true);
  assert.equal(shared.parseCollectionConfig({ ...config, since: "2026-04-26", until: "" }).until, undefined);
  for (const badUntil of ["2026-04-25", "2026-02-30", "2999-01-01", 123]) {
    assert.throws(() => shared.parseCollectionConfig({ ...config, since: "2026-04-26", until: badUntil }));
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "person-collection-range-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(dir, "test.db").replaceAll("\\", "/") } } });
  const oldFetch = global.fetch;
  const previous = { ...process.env };
  t.after(async () => {
    global.fetch = oldFetch;
    for (const key of ["YOUTUBE_API_KEY", "YOUTUBE_FREE_DAILY_LIMIT"]) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    clearTimeout(global.personCollectionTimer);
    delete global.personCollectionTimer;
    delete global.collectionWorker;
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.YOUTUBE_API_KEY = "mock-only";
  process.env.YOUTUBE_FREE_DAILY_LIMIT = "100";
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  const owner = await db.user.create({ data: { username: "admin", role: "ADMIN", password: "pw" } });
  const person = await db.person.create({ data: { name: "아일릿" } });

  const inRange = video("inrange0001", "아일릿 - It's Me", "2026-05-01T10:00:00.000Z");
  const outOfRange = video("outrange001", "아일릿 - 이후 영상", "2026-07-02T00:00:00.000Z");
  const channelMatch = video("badchannel1", "아일릿 - 리믹스", "2026-05-01T10:00:00.000Z");
  channelMatch.snippet.channelTitle = "제외된 채널";
  const byId = new Map([inRange, outOfRange, channelMatch].map(v => [v.id, v]));
  const searchCalls = [];
  global.fetch = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/search")) {
      searchCalls.push(url.searchParams);
      return Response.json({
        items: [...byId.values()].map(v => ({ id: { videoId: v.id }, snippet: { publishedAt: v.snippet.publishedAt } })),
      });
    }
    assert.ok(url.pathname.endsWith("/videos"));
    const ids = url.searchParams.get("id").split(",");
    return Response.json({ items: ids.map(id => byId.get(id)).filter(Boolean) });
  };

  const load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => owner, isAdmin: () => true },
  });
  const collect = load("lib/person-collection.ts");
  t.mock.method(collect, "startPersonCollection", () => {});

  await collect.saveCollection(person.id, owner.id, {
    enabled: true, query: "아일릿", since: "2026-04-26", until: "2026-06-30", exclude: "", excludeChannels: "제외된 채널", limit: 50, interval: 6, reviewOnly: false,
  });

  assert.equal(await collect.runCollection(person.id, true), true);
  assert.equal(searchCalls[0].get("publishedAfter"), "2026-04-25T14:59:59.000Z");
  assert.equal(searchCalls[0].get("publishedBefore"), "2026-06-30T15:00:00.000Z");

  const status = await collect.collectionStatus(person.id);
  assert.equal(status.registered, 1);
  assert.equal(status.config.enabled, false);
  assert.equal(status.nextAt, null);
  assert.match(status.note, /지정 기간 검색 완료/);
  assert.deepEqual(status.reports[0].exclusions, { date: 1, channel: 1 });
  assert.equal((await collect.excludedVideos(person.id, status.reports[0].id, "channel", 0)).videos[0].id, channelMatch.id);
  assert.ok(await db.media.findFirst({ where: { sourceUrl: { contains: inRange.id } } }));
  assert.equal(await db.media.findFirst({ where: { sourceUrl: { contains: outOfRange.id } } }), null);
});
