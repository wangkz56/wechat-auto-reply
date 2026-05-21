var WebSocket = require('ws');
var http = require('http');

http.get('http://localhost:9222/json', function(res) {
  var d = '';
  res.on('data', function(c) { d += c; });
  res.on('end', function() {
    var p = JSON.parse(d).find(function(x) { return x.url && (x.url.indexOf('wx2.qq.com') >= 0 || x.url.indexOf('wx.qq.com') >= 0); });
    if (!p) { console.log('no page'); process.exit(1); return; }
    
    var w = new WebSocket(p.webSocketDebuggerUrl);
    var id = 0;
    var results = [];
    
    w.on('open', function() {
      // Current chat title
      ws('(function(){var el=document.querySelector("[class*=title],[class*=nick]");return el?(el.textContent||"").trim().substring(0,30):"none";})()');
      // Latest msgs
      setTimeout(function() {
        ws('(function(){var els=document.querySelectorAll(".msg");var r=[];for(var i=Math.max(0,els.length-6);i<els.length;i++){r.push((els[i].textContent||"").trim().substring(0,80));}return JSON.stringify(r);})()');
      }, 500);
      // All targets digest
      setTimeout(function() {
        ws('(function(){var items=document.querySelectorAll(".chat_item");var r={};for(var i=0;i<items.length;i++){try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;if(s&&s.chatContact){var nm=s.chatContact.RemarkName||s.chatContact.NickName||"";r[nm]=s.chatContact.MMDigest||"";}}catch(e){}}return JSON.stringify(r);})()');
      }, 1000);
      setTimeout(function() { w.close(); process.exit(0); }, 3000);
    });
    
    function ws(code) {
      w.send(JSON.stringify({id: ++id, method:'Runtime.evaluate', params:{expression:code, returnByValue:true}}));
    }
    
    w.on('message', function(raw) {
      var m = JSON.parse(raw.toString());
      if (m.id && m.result && m.result.result) {
        console.log('[' + m.id + ']', m.result.result.value);
      }
    });
  });
});
