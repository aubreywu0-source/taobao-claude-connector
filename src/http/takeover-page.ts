export const takeoverPageHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
  <title>淘宝人工验证</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f5f5f5;color:#222;font-family:system-ui,-apple-system,sans-serif}
    main{max-width:900px;margin:auto;padding:12px}.notice{background:#fff7e8;border:1px solid #ffd591;border-radius:10px;padding:12px;margin-bottom:10px}
    #screen{display:block;width:100%;height:auto;background:white;border:1px solid #ddd;border-radius:10px;touch-action:none;user-select:none;-webkit-user-drag:none}
    .controls{position:sticky;bottom:0;background:#fff;padding:10px;margin-top:10px;border-radius:10px;box-shadow:0 -2px 12px #0002}
    .row{display:flex;gap:8px}input{flex:1;min-width:0;font-size:18px;padding:12px;border:1px solid #bbb;border-radius:8px}
    button{font-size:16px;padding:11px 14px;border:0;border-radius:8px;background:#ff5000;color:#fff}.secondary{background:#555}
    #status{font-size:13px;color:#666;margin-top:8px}
  </style>
</head>
<body><main>
  <div class="notice"><strong>这是临时人工验证页面。</strong><br>直接点击下方淘宝画面。需要短信验证码时，在这里输入；不要把验证码发给 Claude。登录成功后此页面会自动失效。</div>
  <img id="screen" alt="淘宝验证页面">
  <div class="controls">
    <div class="row"><input id="text" inputmode="numeric" autocomplete="one-time-code" placeholder="点击淘宝输入框后，在这里输入验证码"><button id="type">输入</button><button id="enter" class="secondary">确定</button></div>
    <div id="status">点一下画面即可操作云端淘宝页面。</div>
  </div>
</main>
<script>
  const screen=document.getElementById('screen'),input=document.getElementById('text'),status=document.getElementById('status');
  let busy=false,dragging=false,points=[],lastTime=0;
  function refresh(){if(!busy&&!dragging)screen.src=location.pathname+'/screenshot?t='+Date.now()}
  async function send(path,body){busy=true;status.textContent='正在操作…';try{const r=await fetch(location.pathname+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw new Error(await r.text());status.textContent='操作完成';}catch(e){status.textContent='操作失败：'+e.message;}finally{busy=false;setTimeout(refresh,300)}}
  function point(e,delayMs=0){const r=screen.getBoundingClientRect();return{x:(e.clientX-r.left)*1280/r.width,y:(e.clientY-r.top)*900/r.height,delayMs}}
  screen.addEventListener('pointerdown',e=>{e.preventDefault();dragging=true;points=[point(e)];lastTime=performance.now();screen.setPointerCapture(e.pointerId);status.textContent='正在记录你的拖动…'});
  screen.addEventListener('pointermove',e=>{if(!dragging)return;e.preventDefault();const now=performance.now(),p=point(e,now-lastTime),prev=points[points.length-1];if(!prev||Math.hypot(p.x-prev.x,p.y-prev.y)>3){points.push(p);lastTime=now}});
  screen.addEventListener('pointerup',e=>{if(!dragging)return;e.preventDefault();const now=performance.now();points.push(point(e,now-lastTime));dragging=false;const first=points[0],last=points[points.length-1],distance=Math.hypot(last.x-first.x,last.y-first.y);if(distance<8)send('/click',{x:last.x,y:last.y});else send('/drag',{points:points.slice(0,120)})});
  screen.addEventListener('pointercancel',()=>{dragging=false;points=[];refresh()});
  document.getElementById('type').addEventListener('click',()=>{const text=input.value;if(text){send('/type',{text});input.value=''}});
  document.getElementById('enter').addEventListener('click',()=>send('/key',{key:'Enter'}));
  input.addEventListener('keydown',e=>{if(e.key==='Enter')document.getElementById('type').click()});
  screen.addEventListener('error',()=>{status.textContent='页面正在刷新，或登录已经完成。'});
  refresh();setInterval(refresh,2500);
</script></body></html>`;
