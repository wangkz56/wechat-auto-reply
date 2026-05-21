// check_new_messages.js — 用 MMDigest 读取最新消息（不显示自己的回复）
var WebSocket = require('ws');
var http = require('http');
var fs = require('fs');
var path = require('path');

var CACHE_FILE = path.join(__dirname, 'seen_msgs_cache.json');
var TARGETS = ['京香', '黄凯伦', '院士候选群'];

function loadCache() {
  try { return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); }
  catch (_) { return {}; }
}
function saveCache(data) {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2), 'utf8');
}

// 从群聊消息文本提取发送者
function extractSender(text) {
  // "李冠颉（北方工业）:虽然还是比原来贵就是了。"
  var match = text.match(/^(.+?)[：:]/);
  if (match) return match[1].trim();
  return null;
}

// 判断是否是我自己发的消息（含 🦞 标志）
function isMyOwnMessage(text) {
  return text.indexOf('🦞') >= 0 || text.indexOf('收到') >= 0;
}

http.get('http://localhost:9222/json', function(res) {
  var d = '';
  res.on('data', function(c) { d += c; });
  res.on('end', function() {
    var pages = JSON.parse(d);
    var p = pages.find(function(x) { return x.url && (x.url.indexOf('wx2.qq.com') >= 0 || x.url.indexOf('wx.qq.com') >= 0); });
    if (!p) { console.log('❌ 微信页面未打开'); process.exit(1); return; }
    
    var ws = new WebSocket(p.webSocketDebuggerUrl);
    var id = 0;
    
    ws.on('open', function() {
      var code = '(function(){'
        + 'var items=document.querySelectorAll(".chat_item");'
        + 'var r=[];'
        + 'for(var i=0;i<items.length;i++){'
        + 'try{var s=angular.element(items[i]).scope();while(s&&!s.chatContact)s=s.$parent;'
        + 'if(s&&s.chatContact){'
        + 'var nm=s.chatContact.RemarkName||s.chatContact.NickName||"";'
        + 'var digest=s.chatContact.MMDigest||"";'
        + 'r.push({name:nm,digest:digest});'
        + '}}catch(e){}}'
        + 'return JSON.stringify(r);'
        + '})()';
      
      ws.send(JSON.stringify({id: ++id, method:'Runtime.evaluate', params:{expression:code, returnByValue:true}}));
    });
    
    ws.on('message', function(raw) {
      var m = JSON.parse(raw.toString());
      if (!m.id || !m.result || !m.result.result) return;
      
      try {
        var contacts = JSON.parse(m.result.result.value);
        var cache = loadCache();
        var newMsgs = [];
        var allMsgs = {};
        
        TARGETS.forEach(function(targetName) {
          var contact = contacts.find(function(c) {
            return c.name.indexOf(targetName) >= 0 || targetName.indexOf(c.name) >= 0;
          });
          if (!contact) return;
          
          var msgText = contact.digest || '';
          if (!msgText || msgText.length < 2) return;
          
          allMsgs[targetName] = msgText;
          
          // 跳过自己发的消息（含 🦞 标志的就是龙虾发的）
          if (isMyOwnMessage(msgText)) {
            console.log('  [跳过自己发的] ' + targetName + ': ' + msgText.substring(0, 40));
            // 更新缓存，下次不再显示
            cache[targetName] = msgText;
            return;
          }
          
          // 和缓存比较
          var cached = cache[targetName] || '';
          if (msgText !== cached) {
            var isGroup = (targetName === '院士候选群');
            var sender = isGroup ? (extractSender(msgText) || '未知') : targetName;
            var content = isGroup ? msgText.replace(/^.+?[：:]\s*/, '') : msgText;
            
            newMsgs.push({
              chat: targetName,
              sender: sender,
              content: content.substring(0, 80),
              isGroup: isGroup,
              time: new Date().toLocaleTimeString()
            });
          }
          
          cache[targetName] = msgText;
        });
        
        saveCache(cache);
        
        console.log('\n========================================');
        console.log('📱 新消息检查结果');
        console.log('========================================\n');
        
        if (newMsgs.length === 0) {
          console.log('ℹ️  暂无其他人发的新消息');
        } else {
          newMsgs.forEach(function(msg) {
            var icon = msg.isGroup ? '👥' : '💬';
            console.log(icon + ' [' + msg.chat + '] ' + msg.sender);
            console.log('    > ' + msg.content.substring(0, 60));
            console.log('');
          });
          console.log('--- 共 ' + newMsgs.length + ' 条新消息 ---');
        }
        
        console.log('\n📋 各目标最新:');
        TARGETS.forEach(function(name) {
          var s = allMsgs[name] || '(空)';
          console.log('  [' + name + '] ' + s.substring(0, 60));
        });
        
        ws.close();
        process.exit(0);
      } catch(e) {
        console.log('Error:', e.message);
        ws.close();
        process.exit(0);
      }
    });
  });
});
