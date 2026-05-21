// smart_send.js — 智能发送（导航修复版）
// 用 scope 匹配 + itemClick(UserName) 导航 + .title_name 验证

var target = process.argv[2];
var message = process.argv[3];
if (!target || !message) { console.log('Usage: node smart_send.js "name" "msg"'); process.exit(1); }

var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var LOCK_FILE = path.join(__dirname, 'monitor.lock');
var CACHE_FILE = path.join(__dirname, 'seen_msgs_cache.json');

// ---- 1. Pause monitor ----
var monitorWasRunning = false;
console.log('Pausing monitor...');
try {
  var lockData = fs.readFileSync(LOCK_FILE, 'utf8').trim();
  var pid = parseInt(lockData.split(':')[0]);
  if (pid) {
    try {
      process.kill(pid, 0);
      monitorWasRunning = true;
      process.kill(pid, 'SIGINT');
      console.log('  Stopped monitor (PID: ' + pid + ')');
    } catch(e) {
      try { fs.unlinkSync(LOCK_FILE); } catch(_) {}
    }
  }
} catch(_) { console.log('  Monitor was not running'); }

setTimeout(function() {
  try { fs.unlinkSync(LOCK_FILE); } catch(_) {}
  console.log('Sending to [' + target + ']...');
  
  var WebSocket = require('ws');
  var http = require('http');
  
  http.get('http://localhost:9222/json', function(res) {
    var d = '';
    res.on('data', function(c) { d += c; });
    res.on('end', function() {
      var p = JSON.parse(d).find(function(x) { return x.url && (x.url.indexOf('wx.qq.com') >= 0 || x.url.indexOf('wx2.qq.com') >= 0); });
      if (!p) { console.log('WeChat page not found'); afterSend(); return; }
      
      var ws = new WebSocket(p.webSocketDebuggerUrl);
      var msgId = 0;
      var step = 0;
      
      ws.on('open', function() { next(); });
      
      function next() {
        step++;
        if (step === 1) {
          // Search
          send('(function(){var inp=document.querySelector("input");inp.value=' + JSON.stringify(target) + ';inp.dispatchEvent(new Event("input",{bubbles:true}));if(typeof angular!=="undefined"){try{var s=angular.element(inp).scope();if(s)s.$apply(function(){s.keyword=' + JSON.stringify(target) + ';});}catch(e){}}return"ok";})()');
          setTimeout(next, 2000);
        } else if (step === 2) {
          // Click via Angular itemClick (matching test_send_final.js pattern)
          send('(function(){var items=document.querySelectorAll(".chat_item");for(var i=0;i<items.length;i++){try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact&&(s.chatContact.RemarkName||s.chatContact.NickName||"").indexOf(' + JSON.stringify(target) + ')>=0){if(typeof s.itemClick==="function"){s.$apply(function(){s.itemClick(s.chatContact.UserName);});return"itemclick";}items[i].click();return"clicked";}}catch(e){}}return"nf";})()');
          setTimeout(next, 3000);
        } else if (step === 3) {
          // Verify title
          send('(function(){var el=document.querySelector(".title_name");return el?(el.textContent||"").trim().substring(0,30):"no_title";})()');
          setTimeout(next, 500);
        } else if (step === 4) {
          // Type
          send('(function(){var msg=' + JSON.stringify(message) + ';var inp=document.querySelector("[contenteditable]");if(!inp)return"no";inp.innerHTML="";inp.textContent=msg;inp.dispatchEvent(new Event("input",{bubbles:true}));if(window.angular){try{var s=angular.element(inp).scope();if(s&&s.editAreaCtl&&s.editAreaCtl.setText)s.$apply(function(){s.editAreaCtl.setText(msg);});}catch(e){}}return"typed";})()');
          setTimeout(next, 1000);
        } else if (step === 5) {
          // Method 1: Click send button
          send('(function(){var btn=document.querySelector(".btn_send,a[ng-click*=send],button[class*=send],[class*=btn_send]");if(btn){btn.click();return"btn_click";}return"no_btn";})()');
          setTimeout(next, 1500);
        } else if (step === 6) {
          // Method 2: Enter key fallback
          send('(function(){var inp=document.querySelector("[contenteditable]");if(!inp)return"no";if(window.angular){try{var s=angular.element(inp).scope();if(s&&typeof s.editAreaKeydown==="function"){s.$apply(function(){s.editAreaKeydown({keyCode:13,key:"Enter",ctrlKey:false,shiftKey:false,preventDefault:function(){},stopPropagation:function(){}});});return"sent";}}catch(e){return"err:"+e.message;}}inp.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",keyCode:13,bubbles:true}));return"fb";})()');
          setTimeout(next, 1500);
        } else {
          console.log('Sent!');
          ws.close();
          afterSend();
        }
      }
      
      function send(code) {
        ws.send(JSON.stringify({id: ++msgId, method:'Runtime.evaluate', params:{expression:code, returnByValue:true}}));
      }
    });
  });
  
}, 1500);

function afterSend() {
  // Update cache
  try {
    var cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    cache[target] = message;
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
    console.log('Cache updated');
  } catch(_) {}
  
  if (!monitorWasRunning) {
    console.log('Monitor was off, keeping off');
    process.exit(0);
    return;
  }
  
  console.log('Restarting monitor...');
  var child = cp.spawn('node', [path.join(__dirname, 'monitor_v2.js')], {
    stdio: 'ignore', detached: true, windowsHide: true
  });
  child.unref();
  
  setTimeout(function() {
    try {
      var lock = fs.readFileSync(LOCK_FILE, 'utf8').trim();
      console.log('Monitor resumed (PID: ' + lock.split(':')[0] + ')');
    } catch(_) { console.log('Monitor starting...'); }
    process.exit(0);
  }, 2000);
}
