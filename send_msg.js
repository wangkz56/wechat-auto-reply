// send_msg.js — 给指定联系人发送消息
// 用法: node send_msg.js "联系人名" "消息内容"
// 示例: node send_msg.js "京香" "好的，什么资料的摘要？🦞"

var WebSocket = require('ws');
var http = require('http');
var fs = require('fs');
var path = require('path');

var target = process.argv[2];
var message = process.argv[3];

if (!target || !message) {
  console.log('用法: node send_msg.js "联系人" "消息内容"');
  process.exit(1);
}

console.log('📤 发送到 [' + target + ']: ' + message.substring(0, 40) + (message.length > 40 ? '...' : ''));

http.get('http://localhost:9222/json', function(res) {
  var d = '';
  res.on('data', function(c) { d += c; });
  res.on('end', function() {
    var pages = JSON.parse(d);
    var p = pages.find(function(x) { return x.url && (x.url.indexOf('wx2.qq.com') >= 0 || x.url.indexOf('wx.qq.com') >= 0); });
    if (!p) { console.log('❌ 微信页面未打开'); process.exit(1); return; }

    var ws = new WebSocket(p.webSocketDebuggerUrl);
    var msgId = 0;
    var step = 0; // 0=search, 1=click, 2=type, 3=send

    ws.on('open', function() {
      go();
    });

    function go() {
      step++;
      if (step === 1) {
        // Search
        var code = '(function(){var inp=document.querySelector("input");if(!inp)return"no_input";inp.value=' + JSON.stringify(target) + ';inp.dispatchEvent(new Event("input",{bubbles:true}));if(typeof angular!=="undefined"){try{var s=angular.element(inp).scope();if(s)s.$apply(function(){s.keyword=' + JSON.stringify(target) + ';});}catch(e){}}return"ok";})()';
        ws.send(JSON.stringify({id: ++msgId, method: 'Runtime.evaluate', params: {expression: code, returnByValue: true}}));
        setTimeout(go, 2000);
      } else if (step === 2) {
        // Click via Angular itemClick(UserName) - scope name match
        var code = '(function(){var items=document.querySelectorAll(".chat_item");for(var i=0;i<items.length;i++){try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact&&(s.chatContact.RemarkName||s.chatContact.NickName||"").indexOf(' + JSON.stringify(target) + ')>=0){if(typeof s.itemClick==="function"){s.$apply(function(){s.itemClick(s.chatContact.UserName);});return"itemclick";}items[i].click();return"clicked";}}catch(e){}}return"nf";})()';
        ws.send(JSON.stringify({id: ++msgId, method: 'Runtime.evaluate', params: {expression: code, returnByValue: true}}));
        setTimeout(go, 2000);
      } else if (step === 3) {
        // Type message
        var code = '(function(){var msg=' + JSON.stringify(message) + ';var inp=document.querySelector("[contenteditable]");if(!inp)return"no_input";inp.innerHTML="";inp.textContent=msg;inp.dispatchEvent(new Event("input",{bubbles:true}));if(window.angular){try{var s=angular.element(inp).scope();if(s&&s.editAreaCtl&&s.editAreaCtl.setText)s.$apply(function(){s.editAreaCtl.setText(msg);});}catch(e){}}return"typed";})()';
        ws.send(JSON.stringify({id: ++msgId, method: 'Runtime.evaluate', params: {expression: code, returnByValue: true}}));
        setTimeout(go, 1000);
      } else if (step === 4) {
        // Send (Enter key via Angular)
        var code = '(function(){var inp=document.querySelector("[contenteditable]");if(!inp)return"no";if(window.angular){try{var s=angular.element(inp).scope();if(s&&typeof s.editAreaKeydown==="function"){s.$apply(function(){s.editAreaKeydown({keyCode:13,key:"Enter",ctrlKey:false,shiftKey:false,preventDefault:function(){},stopPropagation:function(){}});});return"sent";}}catch(e){return"err:"+e.message;}}inp.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",keyCode:13,bubbles:true}));return"sent_fallback";})()';
        ws.send(JSON.stringify({id: ++msgId, method: 'Runtime.evaluate', params: {expression: code, returnByValue: true}}));
        setTimeout(go, 1000);
      } else {
        // Done
        console.log('✅ 已发送');
        ws.close();
        process.exit(0);
      }
    }

    ws.on('message', function(raw) {
      var m = JSON.parse(raw.toString());
      if (!m.id) return;
      if (m.result && m.result.result) {
        var val = m.result.result.value;
        if (val === 'ok' || val === 'navigated' || val === 'clicked' || val === 'typed' || val === 'sent' || val === 'sent_fallback') {
          // Normal progress
        } else if (val && val.indexOf('err') >= 0) {
          console.log('⚠️ ' + val);
        }
      }
    });
  });
});
