// send_to.js — 可靠的发送工具（不依赖 smart_send）
// 用法: node send_to.js "院士候选群" "消息内容"
// 特点: 精确 data-username 选择 + 按钮+Enter 双保险

var targetName = process.argv[2];
var message = process.argv[3];
if (!targetName || !message) { console.log('Usage: node send_to.js "name" "msg"'); process.exit(1); }

var WebSocket = require('ws');
var http = require('http');
var GROUP_KEY = JSON.stringify(targetName);
var MSG_JSON = JSON.stringify(message);

http.get('http://localhost:9222/json', function(res) {
  var d = '';
  res.on('data', function(c) { d += c; });
  res.on('end', function() {
    var p = JSON.parse(d).find(function(x) { return x.url && (x.url.indexOf('wx2.qq.com') >= 0 || x.url.indexOf('wx.qq.com') >= 0); });
    if (!p) { console.log('no page'); process.exit(1); return; }
    var w = new WebSocket(p.webSocketDebuggerUrl);
    var id = 0;
    var targetUName = null;
    
    w.on('open', function() {
      // 1. Search
      send('(function(){var inp=document.querySelector("input");inp.value=' + GROUP_KEY + ';inp.dispatchEvent(new Event("input",{bubbles:true}));if(typeof angular!=="undefined"){try{var s=angular.element(inp).scope();if(s)s.$apply(function(){s.keyword=' + GROUP_KEY + ';});}catch(e){}}return"1";})()');
      console.log('[1] Search');
      setTimeout(click, 2500);
    });

    function click() {
      // 2. Find contact and get data-username
      send('(function(){var items=document.querySelectorAll(".chat_item");for(var i=0;i<items.length;i++){try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact&&(s.chatContact.RemarkName||s.chatContact.NickName||"").indexOf(' + GROUP_KEY + ')>=0){window.__target=items[i].getAttribute("data-username");return"found:"+window.__target.substring(0,15);}}catch(e){}}return"nf";})()');
      console.log('[2] Find contact');
      setTimeout(clickByUN, 500);
    }

    function clickByUN() {
      // 3. Click via data-username
      send('(function(){var el=document.querySelector("[data-username=\'"+window.__target+"\']");if(!el)return"no_el";var s=angular.element(el).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact&&s.itemClick){s.$apply(function(){s.itemClick(s.chatContact.UserName);});return"clicked";}return"no_scope";})()');
      console.log('[3] Click by data-username');
      setTimeout(checkTitle, 3000);
    }

    function checkTitle() {
      send('(function(){var el=document.querySelector(".title_name");return el?(el.textContent||"").trim().substring(0,20):"no";})()');
      console.log('[4] Title check');
      setTimeout(typeMsg, 1000);
    }

    function typeMsg() {
      send('(function(){var m=' + MSG_JSON + ';var inp=document.querySelector("[contenteditable]");if(!inp)return"no";inp.innerHTML="";inp.textContent=m;inp.dispatchEvent(new Event("input",{bubbles:true}));if(window.angular){try{var s=angular.element(inp).scope();if(s&&s.editAreaCtl&&s.editAreaCtl.setText)s.$apply(function(){s.editAreaCtl.setText(m);});}catch(e){}}return"typed";})()');
      console.log('[5] Type');
      setTimeout(sendMsg, 1500);
    }

    function sendMsg() {
      // Try button first, then enter
      send('(function(){var btn=document.querySelector(".btn_send");if(btn){btn.click();return"btn";}return"no_btn";})()');
      setTimeout(function() {
        send('(function(){var inp=document.querySelector("[contenteditable]");if(!inp)return;if(window.angular){try{var s=angular.element(inp).scope();if(s&&typeof s.editAreaKeydown==="function"){s.$apply(function(){s.editAreaKeydown({keyCode:13,key:"Enter",ctrlKey:false,shiftKey:false,preventDefault:function(){},stopPropagation:function(){}});});return"enter";}}catch(e){return"err";}}return"fb";})()');
      }, 1500);
      console.log('[6] Send (btn+enter)');
      setTimeout(verify, 3000);
    }

    function verify() {
      send('(function(){var items=document.querySelectorAll(".chat_item");for(var i=0;i<items.length;i++){try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact&&(s.chatContact.RemarkName||s.chatContact.NickName||"").indexOf(' + GROUP_KEY + ')>=0){return JSON.stringify({digest:(s.chatContact.MMDigest||"").substring(0,40),name:(s.chatContact.RemarkName||s.chatContact.NickName)});}}catch(e){}}return"nf";})()');
      console.log('[7] Verify');
      setTimeout(function() { console.log('DONE'); w.close(); process.exit(0); }, 500);
    }

    function send(code) {
      w.send(JSON.stringify({id: ++id, method:'Runtime.evaluate', params:{expression:code, returnByValue:true}}));
    }

    w.on('message', function(raw) {
      var m = JSON.parse(raw.toString());
      if (m.id && m.result && m.result.result) console.log('  >', m.result.result.value);
    });
  });
});
