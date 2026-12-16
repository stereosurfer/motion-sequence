// Browser-only camera adapter. No pixel buffers leave this page. The Mac app uses Vision.
globalThis.MotionCamera=(()=>{
  'use strict';
  const handNames=('wrist thumbCMC thumbMP thumbIP thumb indexMCP indexPIP indexDIP index '+
    'middleMCP middlePIP middleDIP middle ringMCP ringPIP ringDIP ring littleMCP littlePIP littleDIP little').split(' ');
  const poseNames={0:'nose',2:'leftEye',5:'rightEye',7:'leftEar',8:'rightEar',11:'leftShoulder',12:'rightShoulder',
    13:'leftElbow',14:'rightElbow',15:'leftWrist',16:'rightWrist',23:'leftHip',24:'rightHip',25:'leftKnee',
    26:'rightKnee',27:'leftAnkle',28:'rightAnkle'};
  const modes={hands:['HandLandmarker','hand_landmarker',{numHands:2}],
    face:['FaceLandmarker','face_landmarker',{numFaces:1,outputFaceBlendshapes:true}],
    body:['PoseLandmarker','pose_landmarker_lite',{numPoses:1}]};
  const root=new URL('./camera-models/',document.currentScript?.src||document.baseURI);
  const unit=x=>Math.min(1,Math.max(0,x));
  function convert(results,t,aspect){
    const points={},values={};
    // Match the native screen-space convention, including single hands and mirrored wrists.
    function add(key,p){
      if(p&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1){
        // Only the pose model emits per-point visibility. Hand/face results use zero
        // for that absent field. Their presence is already gated by the detector.
        points[key]=[1-p.x,p.y,key.startsWith('body.')?unit(p.visibility??1):1];
      }
    }
    const hands=(results.hands?.landmarks||[]).filter(h=>h[0]&&h[0].x>=0&&h[0].x<=1)
      .sort((a,b)=>b[0].x-a[0].x);
    hands.forEach((h,i)=>{
      const side=(hands.length===1?h[0].x>.5:i===0)?'L.':'R.';
      handNames.forEach((name,j)=>add(side+name,h[j]));
    });
    const body=results.body?.landmarks[0];
    if(body){
      for(const [i,name] of Object.entries(poseNames))add('body.'+name,body[i]);
      for(const [name,i] of [['root',23],['neck',11]]){
        const a=body[i],b=body[i+1];
        if(a&&b)add('body.'+name,{x:(a.x+b.x)/2,y:(a.y+b.y)/2,visibility:Math.min(a.visibility,b.visibility)});
      }
    }
    const face=results.face?.faceLandmarks[0];
    if(face){
      [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146,13,14]
        .forEach((k,i)=>add('face.lip'+i,face[k]));
      const shape=results.face.faceBlendshapes?.[0]?.categories||[];
      const jaw=shape.find(c=>c.categoryName==='jawOpen')?.score;
      const distance=(a,b)=>Math.hypot((face[a].x-face[b].x)*aspect,face[a].y-face[b].y);
      const span=distance(234,454);
      if(span>0){
        values['face.open']=[unit(jaw??distance(13,14)/span*6),1];
        values['face.smile']=[unit((distance(61,291)/span-.295)/.20),1];
      }
    }
    return {v:1,t,aspect,points,values};
  }
  // MediaPipe installs a shared WASM loader on window. Serialize creation across mode switches.
  let loader=Promise.resolve();
  function create(kind,active){
    const run=loader.then(async()=>{
      if(!active())return;
      const vision=await import(new URL('vision.js',root).href);
      const files=await vision.FilesetResolver.forVisionTasks(root.href.slice(0,-1));
      if(!active())return;
      const [type,model,options]=modes[kind];
      return vision[type].createFromOptions(files,{baseOptions:{modelAssetPath:new URL(model+'.task',root).href,
        delegate:'CPU'},runningMode:'VIDEO',...options});
    });
    loader=run.catch(()=>{});
    return run;
  }
  function reason(error,phase){
    if(phase==='models')return '辨識模型載入失敗。請從本機演奏台網址重新開啟。';
    if(phase==='detect')return '辨識中斷，已關閉相機。請重新啟動動作捕捉。';
    switch(error?.name){
      case 'NotAllowedError': case 'SecurityError':
        return '未取得相機權限。請允許此網站使用相機，並檢查 macOS「隱私權與安全性 → 相機」後再試。';
      case 'NotFoundError': case 'OverconstrainedError':return '找不到可用的攝影機。請確認已連接相機。';
      case 'NotReadableError': case 'AbortError':return '無法讀取相機。請確認其他程式已釋放攝影機後再試。';
      default:return '相機沒有傳回畫面。請確認裝置與網站權限後重試。';
    }
  }
  // WebKit can expose a scaled videoWidth while WebGL receives the full camera
  // texture. Resolve the entire frame into one explicitly sized bitmap first.
  function sample(video,canvas,detectors,time){
    const w=video.videoWidth,h=video.videoHeight;
    if(canvas.width!==w)canvas.width=w;
    if(canvas.height!==h)canvas.height=h;
    canvas.getContext('2d',{alpha:false}).drawImage(video,0,0,w,h);
    const results={};
    for(const [key,task] of detectors)results[key]=task.detectForVideo(canvas,time);
    return convert(results,time,w/h);
  }
  function start(mode,emit,status,failed,onVideo){
    let open=true,stream,video,raf,timer,previous=-1,phase='camera';
    let canvas;
    const detectors=[];
    function stop(){
      if(!open)return;
      open=false;cancelAnimationFrame(raf);clearTimeout(timer);
      for(const track of stream?.getTracks()||[])track.stop();
      if(video){video.pause();video.srcObject=null;video.remove();}
      if(canvas)canvas.width=canvas.height=0;
      for(const [,task] of detectors)task.close();
      detectors.length=0;
    }
    function fail(message){if(open){stop();failed(message);}}
    function waitForFrame(){
      clearTimeout(timer);timer=setTimeout(()=>fail('相機已中斷或沒有影格，請重新啟動動作捕捉。'),8000);
    }
    function read(){
      if(!open)return;
      if(video.readyState>=2&&video.videoWidth&&video.videoHeight&&video.currentTime!==previous){
        previous=video.currentTime;
        try{
          // The same snapshot remains on stage until the next synchronous detection.
          emit(sample(video,canvas,detectors,performance.now()),canvas);
          waitForFrame();
        }catch(e){fail(reason(e,'detect'));return;}
      }
      if(open)raf=requestAnimationFrame(read);
    }
    async function connect(){
      if(!globalThis.isSecureContext||!navigator.mediaDevices?.getUserMedia){
        fail('目前頁面無法啟動相機。請用 Safari 或 Chrome 開啟 127.0.0.1 的演奏台。');return;
      }
      if(location.protocol==='file:'){
        fail('請用本機演奏台網址啟動動作捕捉，或開啟 Motion Sequence.app。');return;
      }
      status('等待允許相機');
      const source=await navigator.mediaDevices.getUserMedia({audio:false,
        video:{facingMode:'user',width:{ideal:960},height:{ideal:540},frameRate:{ideal:30}}});
      if(!open){source.getTracks().forEach(t=>t.stop());return;}
      stream=source;
      const track=stream.getVideoTracks()[0];
      if(!track||track.readyState==='ended'){fail('相機已關閉，請重新啟動動作捕捉。');return;}
      track.onended=()=>fail('相機連線中斷，請重新啟動動作捕捉。');
      video=document.createElement('video');
      video.muted=true;video.autoplay=true;video.playsInline=true;video.className='trackingVideo';
      video.setAttribute('aria-hidden','true');
      document.body.append(video);video.srcObject=stream;
      waitForFrame();await video.play();clearTimeout(timer);
      if(!open)return;
      onVideo?.(video);
      phase='models';status('載入本機模型');
      timer=setTimeout(()=>fail('載入模型逾時，已關閉相機。請再試一次。'),30000);
      for(const kind of mode==='all'?['hands','face','body']:[mode]){
        const task=await create(kind,()=>open);
        if(!open){task?.close();return;}
        detectors.push([kind,task]);
      }
      canvas=document.createElement('canvas');
      status('等待第一幀');waitForFrame();read();
    }
    connect().catch(e=>fail(reason(e,phase)));
    return stop;
  }
  return {start,convert,sample};
})();
