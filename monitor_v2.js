// ============================================================
// monitor_v2.js — 微信自动回复 (v5)
// ============================================================
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const http = require('http');

const LOG_FILE = path.join(__dirname, 'replied_log.json');
const LOCK_FILE = path.join(__dirname, 'monitor.lock');

const TARGETS = [
  { name: '京香',       isGroup: false },
  { name: '黄凯伦',     isGroup: false },
  { name: '院士候选群', isGroup: true  },
];

var msgId = 0;
var ws = null;
var running = true;
var reconnectTry = 0;
var timer = null;

function sc(v) { return JSON.stringify(v); }
function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

function httpGet(url) {
  return new Promise(function(resolve, reject) {
    http.get(url, { timeout: 2000 }, function(res) {
      var d = ''; res.on('data', function(c) { d += c; });
      res.on('end', function() { resolve(d); });
    }).on('error', reject);
  });
}

function cdpSend(method, params) {
  return new Promise(function(resolve, reject) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('WS down'));
    var id = ++msgId;
    var handler = function(raw) {
      try {
        var m = JSON.parse(raw.toString());
        if (m.id === id) { ws.removeListener('message', handler); resolve(m); }
      } catch (_) {}
    };
    ws.on('message', handler);
    ws.send(JSON.stringify({ id: id, method: method, params: params }));
    setTimeout(function() { ws.removeListener('message', handler); reject(new Error('Timeout')); }, 8000);
  });
}

function pageEval(code) {
  return cdpSend('Runtime.evaluate', { expression: code, returnByValue: true })
    .then(function(r) {
      if (r.error || (r.result && r.result.exceptionDetails)) return null;
      return r.result && r.result.result ? r.result.result.value : null;
    })
    .catch(function() { return null; });
}

function acquireLock() {
  try {
    var e = fs.readFileSync(LOCK_FILE, 'utf8').trim();
    var p = parseInt(e.split(':')[0]);
    if (p) {
      try { process.kill(p, 0); console.error('[LOCK] Already running pid', p); return false; }
      catch (_) {}
    }
  } catch (_) {}
  fs.writeFileSync(LOCK_FILE, process.pid + ':' + new Date().toISOString(), 'utf8');
  return true;
}

function releaseLock() { try { fs.unlinkSync(LOCK_FILE); } catch (_) {} }

function loadLog() {
  try { return JSON.parse(fs.readFileSync(LOG_FILE, 'utf8')); } catch (_) { return {}; }
}
function saveLog(d) { fs.writeFileSync(LOG_FILE, JSON.stringify(d, null, 2), 'utf8'); }

function findCDP() {
  return httpGet('http://localhost:9222/json').then(function(json) {
    var pages = JSON.parse(json);
    for (var i = 0; i < pages.length; i++) {
      var u = pages[i].url || '';
      if (u.indexOf('wx.qq.com') >= 0 || u.indexOf('wx2.qq.com') >= 0) return pages[i].webSocketDebuggerUrl;
    }
    if (pages.length > 0 && pages[0].webSocketDebuggerUrl) return pages[0].webSocketDebuggerUrl;
    throw new Error('No WeChat page');
  });
}

function goToChat(name) {
  return pageEval('(function(){'
    + 'var inp=document.querySelector("input");if(!inp)return;'
    + 'inp.value=' + sc(name) + ';'
    + 'inp.dispatchEvent(new Event("input",{bubbles:true}));'
    + 'if(typeof angular!=="undefined"){try{var s=angular.element(inp).scope();if(s)s.$apply(function(){s.keyword=' + sc(name) + ';});}catch(e){}}'
    + 'return;})()')
    .then(function() { return sleep(2000); })
    .then(function() {
      return pageEval('(function(){'
        + 'var items=document.querySelectorAll(".chat_item");'
        + 'for(var i=0;i<items.length;i++){'
        + 'var txt=(items[i].textContent||"");'
        + 'if(txt.indexOf(' + sc(name) + ')>=0){'
        + 'try{var s=angular.element(items[i]).scope();'
        + 'while(s&&!s.chatContact)s=s.$parent;'
        + 'if(s&&s.chatContact&&s.$parent){'
        + 's.$parent.$apply(function(){s.$parent.showChatContentByUserName(s.chatContact.UserName);});'
        + 'return"navigated";'
        + '}}catch(e){}'
        + 'items[i].click();return"clicked";'
        + '}}'
        + 'return"nf";})()');
    })
    .then(function(c) {
      if (!c || c === 'nf') { console.log('  [Nav] ' + name + ' not found'); return false; }
      return sleep(2000).then(function() {
        return pageEval('(function(){var el=document.querySelector("[class*=title],[class*=nick]");return el?(el.textContent||"").trim().substring(0,20):"";})()');
      }).then(function(title) {
        console.log('  [Nav] ' + name + ' -> ' + c + ' | title: ' + (title || '?'));
        return true;
      });
    });
}

function buildMsgReader(isGroup) {
  var code = '(function(){'
    + 'var els=document.querySelectorAll(".msg");'
    + 'var r=[];var seen={};'
    + 'for(var i=0;i<els.length;i++){'
    + 'var el=els[i];'
    + 'var text=(el.textContent||"").trim();'
    + 'var cls=(el.className||"");'
    + 'var rect=el.getBoundingClientRect();'
    + 'if(rect.width<=0||rect.height<=0)continue;'
    + 'if(text.length<2)continue;';
  if (isGroup) {
    code += 'if(text.indexOf("龙虾")<0)continue;';
  }
  code += 'if(/^\\[[^\\[\\]]+\\]$/.test(text))continue;'
    + 'if(/^(下载微信|以上是|该群)/.test(text))continue;'
    // Skip own messages (class contains "me")
    + 'if(cls.indexOf(" me ")>=0)continue;'
    + 'if(seen[text])continue;seen[text]=true;'
    + 'r.push(text.substring(0,80));'
    + '}return JSON.stringify(r);})()';
  return code;
}

function getReply(text, isGroup) {
  var t = (text || '').trim();
  
  // Questions about token / how 龙虾 works
  if (/token|密钥|api|key|怎么[用干活]/.test(t)) {
    return '嗯，确实需要API token才能干活。王老板给我配了额度，目前够用。不过Token消耗快的时候可能会卡壳，大佬们有什么token平价渠道可以推荐吗 🦞';
  }
  if (/只[会能]回/.test(t)) return '哈哈在调了在调了，王老板让我慢慢学习怎么聊天 🦞';
  
  if (/谢谢|感谢|多谢/.test(t)) return '不客气 🦞';
  if (/你好|哈喽|hello|hi/i.test(t) && t.length < 20) return '你好呀 🦞';
  if (/干嘛|在吗|在不在/.test(t)) return '在呢 什么事啊 🦞';
  if (/意见|提高|效果|有待/.test(t)) return '还在调试中 大家多提意见 🦞';
  if (/收到|只会|好的/.test(t) && t.length < 15) return '不客气 🦞';
  return '收到 🦞';
}

function sendReply(text) {
  return pageEval('(function(){'
    + 'var msg=' + sc(text) + ';'
    + 'var inp=document.querySelector("[contenteditable]");'
    + 'if(!inp)return"no";'
    + 'inp.innerHTML="";inp.textContent=msg;'
    + 'inp.dispatchEvent(new Event("input",{bubbles:true}));'
    + 'if(window.angular){try{var s=angular.element(inp).scope();if(s&&s.editAreaCtl&&s.editAreaCtl.setText)s.$apply(function(){s.editAreaCtl.setText(msg);});}catch(e){}}'
    + 'return"ok";})()')
    .then(function(r) {
      if (r !== 'ok') return r;
      return sleep(800).then(function() {
        return pageEval('(function(){'
          + 'var inp=document.querySelector("[contenteditable]");if(!inp)return"no";'
          + 'if(window.angular){try{var s=angular.element(inp).scope();'
          + 'if(s&&typeof s.editAreaKeydown==="function"){s.$apply(function(){'
          + 's.editAreaKeydown({keyCode:13,key:"Enter",ctrlKey:false,shiftKey:false,'
          + 'preventDefault:function(){},stopPropagation:function(){}});});return"sent";}}'
          + 'catch(e){return"err:"+e.message;}}'
          + 'inp.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",keyCode:13,bubbles:true}));'
          + 'return"fallback";})()');
      });
    });
}

function processTarget(target) {
  var name = target.name;
  var isGroup = target.isGroup || false;
  var rateMs = isGroup ? 120000 : 30000;

  var log = loadLog();
  if (!log[name]) log[name] = [];
  if (Date.now() - ((log._lastTimes || {})[name] || 0) < rateMs) return Promise.resolve();

  return goToChat(name).then(function(navOk) {
    if (!navOk) return;

    return pageEval(buildMsgReader(isGroup)).then(function(raw) {
      if (!raw) return;
      var msgs;
      try { msgs = JSON.parse(raw); } catch (_) { return; }
      if (!msgs || msgs.length === 0) return;

      var fresh = [];
      for (var i = 0; i < msgs.length; i++) {
        if (log[name].indexOf(msgs[i]) < 0) fresh.push(msgs[i]);
      }
      if (fresh.length === 0) return;

      var text = fresh[fresh.length - 1];
      var reply = getReply(text, isGroup);

      console.log('[' + new Date().toLocaleTimeString() + '] ' + name + '> ' + text.substring(0, 50));

      // Think for 2-5 seconds before replying (simulate思考)
      var thinkTime = 2000 + Math.floor(Math.random() * 3000);
      console.log('  thinking ' + (thinkTime / 1000) + 's...');
      return sleep(thinkTime).then(function() {
        return goToChat(name);
      }).then(function(ok2) {
        if (!ok2) return;
        return sendReply(reply).then(function(sr) {
          console.log('  ' + sr + ': ' + reply.substring(0, 30));

          log[name].push(text);
          if (log[name].indexOf('__INTRO__') < 0) log[name].push('__INTRO__');
          log[name] = log[name].slice(-50);
          if (!log._lastTimes) log._lastTimes = {};
          log._lastTimes[name] = Date.now();
          saveLog(log);
        });
      });
    });
  });
}

function connect() {
  return findCDP().then(function(url) {
    ws = new WebSocket(url);
    ws.on('open', function() {
      console.log('[WS] Connected');
      reconnectTry = 0;
      loop();
    });
    ws.on('close', function() { console.log('[WS] Closed'); ws = null; reconnect(); });
    ws.on('error', function(e) { console.error('[WS]', e.message); });
  }).catch(function(e) {
    console.error('[CDP]', e.message);
    reconnect();
  });
}

function loop() {
  if (!running) return;
  timer = setTimeout(function() {
    if (!running || !ws || ws.readyState !== WebSocket.OPEN) return;
    var chain = Promise.resolve();
    for (var i = 0; i < TARGETS.length; i++) {
      (function(t) {
        chain = chain.then(function() {
          return processTarget(t).catch(function(e) {
            console.error('[Err] ' + t.name + ': ' + e.message);
          });
        });
      })(TARGETS[i]);
    }
    chain.then(function() { loop(); });
  }, 8000);
}

function reconnect() {
  var d = Math.min(1000 * Math.pow(2, reconnectTry), 30000);
  reconnectTry++;
  console.log('[Reconnect] in ' + (d / 1000) + 's');
  setTimeout(function() { if (running) connect(); }, d);
}

process.on('SIGINT', function() { console.log('[Stop]'); running = false; clearTimeout(timer); if (ws) ws.close(); releaseLock(); process.exit(0); });
process.on('SIGTERM', function() { running = false; clearTimeout(timer); if (ws) ws.close(); releaseLock(); process.exit(0); });

if (!acquireLock()) process.exit(1);
console.log('[Monitor] PID ' + process.pid);
console.log('[Monitor] Private: 京香, 黄凯伦 | Group(only 龙虾): 院士候选群');
connect();
