const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter}=require('node:events');
const { createNotifications, formatEvent, requestAction } = require('./admin-notifications.cjs');
test('persistent retry survives restart; payload excludes secrets and arbitrary fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-alert-test-'));
  let time = Date.now(), calls = [];
  const env = { ADMIN_EVENTS_DIR: dir, ADMIN_TELEGRAM_ENABLED: 'true', ADMIN_TELEGRAM_BOT_TOKEN: 'test', ADMIN_TELEGRAM_CHAT_ID: '123' };
  try {
    const first = createNotifications('سند', { env, clock: () => time, autoStart: false, transport: async () => { throw Error('offline'); } });
    assert.equal(first.record('scanner.import', { id: 'u1', name: 'محمد', password: 'SECRET', body: 'PRIVATE' }), true);
    time += 60001;
    await first.tick();
    assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length, 1);
    const saved = fs.readFileSync(path.join(dir, fs.readdirSync(dir).filter(name => !name.startsWith('dedup-'))[0]), 'utf8');
    assert.doesNotMatch(saved, /SECRET|PRIVATE/);
    time += 20000;
    const second = createNotifications('سند', { env, clock: () => time, autoStart: false, transport: async (_url, options) => { calls.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ ok: true }) }; } });
    await second.tick(); await second.tick();
    assert.equal(calls.length, 1); assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length, 0);
    assert.match(calls[0].text, /سند/); assert.match(calls[0].text, /محمد/); assert.match(calls[0].text, /مزامنة ناجز/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('disabled alerts do not create storage or send; request classifier never returns URL tokens', () => {
  const alerts = createNotifications('معيار', { env: {}, autoStart: false });
  assert.equal(alerts.record('auth.login', { id: '1' }), false);
  assert.equal(requestAction('GET', '/api/me'), null);
  assert.equal(requestAction('POST', '/api/ops/browser-result'), null);
  assert.equal(requestAction('POST', '/api/ads'), null);
  assert.equal(requestAction('POST', '/api/password/reset/SECRET'), null);
  assert.doesNotMatch(formatEvent('ركن', { id: '1', at: Date.now(), action: 'whatsapp.click' }), /أرسل رسالة/);
});
test('request observation reports only successful authentication and avoids audit duplicates',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'admin-observer-test-'));
  try{
    const env={ADMIN_EVENTS_DIR:dir,ADMIN_TELEGRAM_ENABLED:'true',ADMIN_TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_CHAT_ID:'123'};
    const alerts=createNotifications('فائض',{env,autoStart:false});
    for(const status of [200,401,500]){
      const res=new EventEmitter();res.statusCode=status;
      await alerts.observe({method:'POST',url:'/api/login'},res,()=>({id:'u1',name:'عميل'}),async()=>{});
      res.emit('finish');
    }
    assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length,1);
    const res=new EventEmitter();res.statusCode=200;
    await alerts.observe({method:'POST',url:'/api/scanner/import'},res,()=>({id:'u1'}),async()=>{alerts.record('scanner.import',{id:'u1'});});
    res.emit('finish');assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length,2);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('legacy browser events never generate notifications',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'admin-public-test-'));
  try{
    const alerts=createNotifications('ركن',{env:{ADMIN_EVENTS_DIR:dir,ADMIN_TELEGRAM_ENABLED:'true',ADMIN_TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_CHAT_ID:'123'},autoStart:false});
    const res=()=>({setHeader(){},writeHead(status){this.status=status;},end(){}});
    let response=res();await alerts.handlePublicEvent({headers:{host:'example.com',origin:'https://evil.example'},body:{kind:'page.view'}},response);assert.equal(response.status,204);
    response=res();await alerts.handlePublicEvent({headers:{host:'example.com',origin:'https://example.com'},body:{kind:'password',password:'SECRET'}},response);assert.equal(response.status,204);
    response=res();await alerts.handlePublicEvent({headers:{host:'example.com',origin:'https://example.com'},body:{kind:'whatsapp.click',password:'SECRET'}},response);assert.equal(response.status,204);
    const files=fs.readdirSync(dir).filter(name => !name.startsWith('dedup-'));assert.equal(files.length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('private operations and old queued actions are discarded',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'admin-important-test-'));let sends=0;
  try{
    const alerts=createNotifications('سند',{env:{ADMIN_EVENTS_DIR:dir,ADMIN_TELEGRAM_ENABLED:'true',ADMIN_TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_CHAT_ID:'123'},autoStart:false,transport:async()=>{sends++;return{ok:true,json:async()=>({ok:true})};}});
    assert.equal(alerts.record('page.view',{id:'u1',name:'عميل'}),false);
    fs.writeFileSync(path.join(dir,'1000-aaaa.json'),JSON.stringify({id:'aaaa',at:1000,action:'task.created',nextAttempt:0}));
    assert.equal(alerts.record('ad.updated',{id:'u1'}),false);
    assert.equal(alerts.record('auth.login',{id:'u1',name:'عميل'}),true);
    await alerts.tick();assert.equal(sends,1);assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length,0);
    const res={setHeader(){},writeHead(status){this.status=status;},end(){}};
    await alerts.handlePublicEvent({headers:{host:'example.com',origin:'https://example.com'},body:{kind:'page.view'}},res);
    assert.equal(res.status,204);assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Sanad events display the product used by the customer', () => {
  for (const [action, product] of [['auth.login', 'سند لإدارة المحاماة'], ['amlak.login', 'سند لإدارة الأملاك'], ['amlak.scanner_import', 'سند لإدارة الأملاك']]) {
    assert.ok(formatEvent('سند لإدارة المحاماة', { action, at: Date.now() }).includes(product));
  }
});

test('legacy sync batches collapse across restart and wait for a quiet minute', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-sync-test-'));
  let time = Date.now();
  const sent = [];
  const options = {
    env: { ADMIN_EVENTS_DIR: dir, ADMIN_TELEGRAM_ENABLED: 'true', ADMIN_TELEGRAM_BOT_TOKEN: 'test', ADMIN_TELEGRAM_CHAT_ID: '123' },
    clock: () => time, autoStart: false,
    transport: async (_url, request) => { sent.push(JSON.parse(request.body)); return { ok: true, json: async () => ({ ok: true }) }; }
  };
  try {
    const first = createNotifications('سند لإدارة المحاماة', options);
    for (let i = 0; i < 100; i++) first.record('scanner.import', { id: 'lawyer', name: 'محام' });
    assert.equal(fs.readdirSync(dir).filter(name => !name.startsWith('dedup-')).length, 1);
    await first.tick();
    assert.equal(sent.length, 0);
    const restarted = createNotifications('سند لإدارة المحاماة', options);
    time += 60001;
    await restarted.tick();
    assert.equal(sent.length, 1);
    restarted.record('scanner.import', { id: 'lawyer' });
    time += 60001;
    await restarted.tick();
    assert.equal(sent.length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('password reset requests and email completion produce privacy-limited alerts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-reset-test-'));
  const sent = [];
  try {
    const alerts = createNotifications('سند لإدارة المحاماة', {
      env: { ADMIN_EVENTS_DIR: dir, ADMIN_TELEGRAM_ENABLED: 'true', ADMIN_TELEGRAM_BOT_TOKEN: 'test', ADMIN_TELEGRAM_CHAT_ID: '123' },
      autoStart: false,
      transport: async (_url, request) => { sent.push(JSON.parse(request.body)); return { ok: true, json: async () => ({ ok: true }) }; }
    });
    for (const action of ['password_reset.requested', 'password_reset.emailed', 'password_reset.completed', 'password_reset.completed_by_email']) {
      assert.equal(alerts.record(action, { id: 'lawyer', name: 'محام', password: 'SECRET', token: 'PRIVATE' }), true);
      await alerts.tick();
    }
    assert.equal(sent.length, 4);
    for (const message of sent) {
      assert.match(message.text, /تعيين كلمة المرور/);
      assert.doesNotMatch(message.text, /SECRET|PRIVATE/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('follow-up deduplication survives restarts and keeps customers and transactions distinct', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-followup-test-'));
  let time = Date.now();
  const sent = [];
  const options = {
    env: { ADMIN_EVENTS_DIR: dir, ADMIN_TELEGRAM_ENABLED: 'true', ADMIN_TELEGRAM_BOT_TOKEN: 'test', ADMIN_TELEGRAM_CHAT_ID: '123' },
    clock: () => time, autoStart: false,
    transport: async (_url, request) => { sent.push(JSON.parse(request.body)); return { ok: true, json: async () => ({ ok: true }) }; }
  };
  try {
    const alerts = createNotifications('سند لإدارة المحاماة', options);
    const customer = { id: 'u1', name: 'عميل', password: 'SECRET' };
    assert.equal(alerts.record('auth.login', customer), true);
    await alerts.tick();
    const restarted = createNotifications('سند لإدارة المحاماة', options);
    assert.equal(restarted.record('auth.login', customer), false);
    assert.equal(restarted.record('auth.login', { id: 'u2' }), true);
    assert.equal(restarted.record('payment.received', customer, { key: 'invoice-1', amount: 199, product: 'amlak', password: 'PRIVATE' }), true);
    assert.equal(restarted.record('payment.received', customer, { key: 'invoice-1', product: 'amlak' }), false);
    assert.equal(restarted.record('payment.received', customer, { key: 'invoice-2', product: 'amlak' }), true);
    for (let i = 0; i < 3; i++) await restarted.tick();
    assert.equal(sent.length, 4);
    const payment = sent.find(message => message.text.includes('199'));
    assert.match(payment.text, /سند لإدارة الأملاك/);
    assert.doesNotMatch(JSON.stringify(sent), /SECRET|PRIVATE|invoice-/);
    time += 86400001;
    assert.equal(restarted.record('auth.login', customer), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WhatsApp ignores unconfirmed requests, purges old noise and limits all anonymous clicks to one hourly alert', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rukn-whatsapp-test-'));
  let time = Date.now();
  let sends = 0;
  const options = {
    env: {ADMIN_EVENTS_DIR:dir,ADMIN_TELEGRAM_ENABLED:'true',ADMIN_TELEGRAM_BOT_TOKEN:'test',ADMIN_TELEGRAM_CHAT_ID:'123'},
    clock: () => time, autoStart:false,
    transport: async () => {sends++;return {ok:true,json:async()=>({ok:true})};}
  };
  try {
    const alerts = createNotifications('ركن الأنظمة القانونية', options);
    for (let i=0;i<30;i++) {
      fs.writeFileSync(path.join(dir, (time-i)+'-aaaa.json'),JSON.stringify({action:'whatsapp.click',at:time-i,nextAttempt:0}));
      assert.equal(alerts.record('whatsapp.click', {}, {key:'changing-ip-'+i}),false);
    }
    await alerts.tick();
    assert.equal(sends,0);
    assert.equal(fs.readdirSync(dir).length,0);
    assert.equal(alerts.record('whatsapp.click', {}, {userGesture:true,key:'visitor-1'}),true);
    const restarted = createNotifications('ركن الأنظمة القانونية', options);
    for (let i=0;i<30;i++) assert.equal(restarted.record('whatsapp.click', {}, {userGesture:true,key:'visitor-'+i}),false);
    await restarted.tick();
    assert.equal(sends,1);
    time+=3599999;
    assert.equal(restarted.record('whatsapp.click', {}, {userGesture:true}),false);
    time+=2;
    assert.equal(restarted.record('whatsapp.click', {}, {userGesture:true}),true);
    await restarted.tick();
    assert.equal(sends,2);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
