// 小屋配乐用缓慢的分解和弦和留白，尾音绕回第一小节。
function cabinPiano(context) {
  const rate = 22050, beat = .94;
  const chords = [[50,57,61,66],[47,54,57,62],[43,54,59,62],[45,52,59,61],
                  [50,57,62,69],[47,54,62,66],[43,55,59,64],[45,52,57,61]];
  const melody = [[73,69],[66],[71,69],[64],[69,73],[74,69],[67,66],[64,61]];
  const buffer = context.createBuffer(2, Math.round(32*beat*rate), rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  function note(start, key, strength, decay) {
    const omega = 2*Math.PI*440*2**((key-69)/12)/rate, onset = Math.round(start*rate);
    for (let i=0; i<decay*5*rate; i++) {
      const t=i/rate, envelope=Math.min(t/.018,1)*Math.exp(-t/decay);
      const sample=strength*envelope*(Math.sin(omega*i)+.29*Math.exp(-2*t)*Math.sin(omega*i*2.001)+.12*Math.exp(-3*t)*Math.sin(omega*i*3));
      const pos=(onset+i)%left.length;
      left[pos]+=sample; right[pos]+=.94*sample;
      left[(pos+2911)%left.length]+=.10*sample; right[(pos+4079)%right.length]+=.15*sample;
    }
  }
  chords.forEach((chord, bar) => {
    const t=bar*4*beat;
    chord.forEach((key,i)=>note(t+[0,.56,1.08,2.10][i]*beat,key,i===0?.20:.12,i===0?.88:.65));
    melody[bar].forEach((key,i)=>note(t+(i===0?1.55:3.15)*beat,key,.16,.72));
  });
  return buffer;
}

function cabinFire(context) {
  const rate=22050, buffer=context.createBuffer(1,rate*12,rate), data=buffer.getChannelData(0);
  let low=0, crackle=0;
  for (let i=0;i<data.length;i++) {
    const noise=2*Math.random()-1;
    low=.975*low+.025*noise;
    if (Math.random()<.00065) crackle=.12+.35*Math.random();
    crackle*=.976;
    data[i]=(1.5*low+noise*crackle)*Math.min(1,i/300,(data.length-1-i)/300);
  }
  return buffer;
}

function createCabinAudio(root, state) {
  const toggle=root.querySelector('#wh-audio'), volume=root.querySelector('#wh-volume'), status=root.querySelector('#wh-sound');
  const storageKey='warm-house-audio-v1';
  let muted=false;
  try {
    const prefs=JSON.parse(localStorage.getItem(storageKey));
    if (prefs) {
      muted=prefs.muted===true;
      if (Number.isFinite(prefs.volume)) volume.value=prefs.volume;
    }
  } catch {}
  const save=()=>{try {localStorage.setItem(storageKey,JSON.stringify({muted,volume:Number(volume.value)}));} catch {}};
  let ctx, master, outside, windowGain, loading, ready=false, failed=false, suspendTimer;
  const layers={};
  function sync() {
    const playing=ready&&!muted&&ctx.state==='running', focusing=state.mode==='focus';
    const ambience={rain:'细雨',clear:'林间鸟鸣',snow:'雪地轻风'}[state.weather];
    const weather=(state.window?'窗边':'隔窗')+ambience;
    toggle.setAttribute('aria-pressed',String(playing));
    toggle.textContent=playing?'静音':loading&&!ready&&!muted?'正在开启…':'开启声音';
    status.textContent=failed?'音频未能播放，点「开启声音」重试。':
      (muted?'已静音 · ':'')+[weather,...(state.fire?['炉火']:[]),...(focusing?[]:['小屋钢琴'])].join(' · ');
    if (!ready) return;
    const now=ctx.currentTime;
    function fade(param,value,seconds) {
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
      else {
        const current=param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(current,now);
      }
      param.linearRampToValueAtTime(value,now+seconds);
    }
    fade(master.gain,muted?0:Number(volume.value)/100,.18);
    // 窗扇约半秒合拢，隔窗仍听得见雨和风，让穿透力强的鸟声退得更远。
    const closedLevel={rain:.33,clear:.22,snow:.29}[state.weather];
    fade(windowGain.gain,state.window?1:closedLevel,.55);
    fade(outside.frequency,state.window?7900:2050,.55);
    const track={rain:'rain',clear:'birds',snow:'wind'}[state.weather];
    for (const name of ['rain','birds','wind']) {
      fade(layers[name].gain,name===track?(focusing?1:.77):0,1.4);
    }
    fade(layers.fire.gain,state.fire?(focusing?.19:.27):0,.7);
    fade(layers.piano.gain,focusing?0:.80,1.6);
  }
  async function prepare() {
    const tracks=await Promise.all(Object.entries(window.houseRecordings).map(async ([name,encoded])=>{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const buffer=await ctx.decodeAudioData(bytes.buffer);
      // 补偿三段原录音的响度差，限制增益，保留自然起伏。
      const data=buffer.getChannelData(0); let power=0, count=0;
      for (let i=0;i<data.length;i+=32) {power+=data[i]*data[i];count++;}
      return [name,buffer,Math.min(3,.12/Math.sqrt(power/count))];
    }));
    tracks.push(['piano',cabinPiano(ctx),1],['fire',cabinFire(ctx),1]);
    master=ctx.createGain(); master.gain.value=0; master.connect(ctx.destination);
    windowGain=ctx.createGain(); windowGain.gain.value=0; windowGain.connect(master);
    outside=ctx.createBiquadFilter(); outside.type='lowpass'; outside.Q.value=.6; outside.connect(windowGain);
    for (const [name,buffer,scale] of tracks) {
      const source=ctx.createBufferSource(), trim=ctx.createGain(), layer=ctx.createGain();
      source.buffer=buffer; source.loop=true; trim.gain.value=scale; layer.gain.value=0;
      source.connect(trim); trim.connect(layer); layer.connect(name==='fire'||name==='piano'?master:outside);
      layers[name]=layer; source.start();
    }
    ready=true;
  }
  async function start() {
    if (muted||loading||(ready&&ctx.state==='running')) return;
    clearTimeout(suspendTimer);
    try {
      failed=false;
      ctx ||= new AudioContext();
      const resumed=ctx.resume();
      loading=Promise.all([resumed,ready?Promise.resolve():prepare()]);
      sync();
      await loading;
    } catch {
      failed=true; ready=false;
      if (ctx) await ctx.close().catch(()=>{});
      ctx=null;
    } finally {loading=null;sync();}
  }
  toggle.addEventListener('click',()=>{
    muted=!muted&&(ready&&ctx.state==='running'||!!loading);
    save();
    if (muted) {
      sync();
      suspendTimer=setTimeout(()=>{if(muted&&ctx)ctx.suspend().then(sync).catch(()=>{});},240);
    } else {clearTimeout(suspendTimer);start();sync();}
  });
  volume.addEventListener('input',()=>{save();sync();start();});
  root.addEventListener('change',start);
  root.addEventListener('click',e=>{if (!toggle.contains(e.target)) start();});
  return sync;
}
