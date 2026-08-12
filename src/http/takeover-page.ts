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
  let busy=false,pointerActive=false,dragMode=false,points=[],lastTime=0,startClientX=0,startClientY=0;
  function refresh(){if(!busy&&!pointerActive)screen.src=location.pathname+'/screenshot?t='+Date.now()}
  async function send(path,body){busy=true;status.textContent='正在操作…';try{const r=await fetch(location.pathname+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw new Error(await r.text());status.textContent='操作完成';}catch(e){status.textContent='操作失败：'+e.message;}finally{busy=false;setTimeout(refresh,300)}}
  function point(e,delayMs=0){const r=screen.getBoundingClientRect();return{x:(e.clientX-r.left)*1280/r.width,y:(e.clientY-r.top)*900/r.height,delayMs}}
  screen.addEventListener('pointerdown',e=>{e.preventDefault();pointerActive=true;dragMode=false;startClientX=e.clientX;startClientY=e.clientY;points=[point(e)];lastTime=performance.now();try{screen.setPointerCapture(e.pointerId)}catch{}status.textContent='松开即可点击'});
  screen.addEventListener('pointermove',e=>{if(!pointerActive)return;e.preventDefault();const dx=e.clientX-startClientX,dy=e.clientY-startClientY;if(!dragMode&&Math.abs(dx)>28&&Math.abs(dx)>Math.abs(dy)*1.5){dragMode=true;status.textContent='正在横向拖动…'}if(!dragMode)return;const now=performance.now(),p=point(e,now-lastTime),prev=points[points.length-1];if(!prev||Math.hypot(p.x-prev.x,p.y-prev.y)>3){points.push(p);lastTime=now}});
  function finishPointer(e,cancelled=false){if(!pointerActive)return;const now=performance.now();const last=point(e,now-lastTime);if(dragMode)points.push(last);pointerActive=false;try{screen.releasePointerCapture(e.pointerId)}catch{}if(cancelled){points=[];status.textContent='操作已取消';refresh();return}if(dragMode&&points.length>=2)send('/drag',{points:points.slice(0,120)});else send('/click',{x:last.x,y:last.y})}
  screen.addEventListener('pointerup',e=>{e.preventDefault();finishPointer(e)});
  screen.addEventListener('pointercancel',e=>finishPointer(e,true));
  window.addEventListener('blur',()=>{if(pointerActive){pointerActive=false;dragMode=false;points=[];status.textContent='操作已取消';refresh()}});
  document.getElementById('type').addEventListener('click',()=>{const text=input.value;if(text){send('/type',{text});input.value=''}});
  document.getElementById('enter').addEventListener('click',()=>send('/key',{key:'Enter'}));
  input.addEventListener('keydown',e=>{if(e.key==='Enter')document.getElementById('type').click()});
  screen.addEventListener('error',()=>{status.textContent='页面正在刷新，或登录已经完成。'});
  refresh();setInterval(refresh,2500);
</script></body></html>`;
