const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    // 在真正的扬声器出口旁测量音量，避免把文字切换误判为有声。
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      const sources = [], outputs = new WeakMap();
      AudioNode.prototype.connect = function (target, ...args) {
        if (!(this.context instanceof AudioContext)) return connect.call(this,target,...args);
        outputs.set(this,target);
        if (this instanceof AudioBufferSourceNode) sources.push(this);
        if (this instanceof BiquadFilterNode) window.windowFilter=this;
        if (target instanceof AudioDestinationNode && this.context instanceof AudioContext) {
          const meter = this.context.createAnalyser();
          connect.call(this, meter);
          window.level = () => {
            const samples = new Float32Array(meter.fftSize);
            meter.getFloatTimeDomainData(samples);
            return Math.sqrt(samples.reduce((sum, x) => sum + x*x, 0) / samples.length);
          };
        }
        return connect.call(this, target, ...args);
      };
      window.layerLevels=()=>sources.map(source=>outputs.get(outputs.get(source)).gain.value);
      // 用同一段原始录音测两次，避开鸟鸣自身忽响忽轻的影响。
      window.outdoorRms=async index=>{
        const live=sources[index], master=outputs.get(outputs.get(outputs.get(sources[3])));
        const offline=new OfflineAudioContext(1,48000*4,48000);
        const clip=offline.createBufferSource();
        clip.buffer=live.buffer;
        let tail=clip;
        for(let node=outputs.get(live); node!==master; node=outputs.get(node)){
          const copy=node instanceof BiquadFilterNode?offline.createBiquadFilter():offline.createGain();
          if(node instanceof BiquadFilterNode){
            copy.type=node.type; copy.frequency.value=node.frequency.value; copy.Q.value=node.Q.value;
          } else copy.gain.value=node.gain.value;
          tail.connect(copy); tail=copy;
        }
        tail.connect(offline.destination); clip.start(0,2);
        const data=(await offline.startRendering()).getChannelData(0);
        return Math.sqrt(data.reduce((sum,v)=>sum+v*v,0)/data.length);
      };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const toggle = page.locator('#wh-audio'), status = page.locator('#wh-sound');
    assert.equal(await toggle.count(), 1, '需要可操作的声音开关');
    await toggle.click();
    await page.waitForFunction(() => window.level?.() > .001);
    assert.match(await status.innerText(), /雨.*钢琴/);
    await page.waitForFunction(()=>layerLevels()[3]>.7);
    await page.click('#wh-window');
    await page.waitForFunction(()=>windowFilter.frequency.value>7600);
    await page.waitForFunction(()=>!document.querySelector('#wh-motion').textContent);
    await page.selectOption('#wh-light','night');
    async function measureWeather(){
      const result=[];
      for(const [weather,index] of [['clear',1],['rain',0],['snow',2]]){
        await page.selectOption('#wh-weather',weather);
        await page.waitForTimeout(1600);
        result.push(await page.evaluate(i=>outdoorRms(i),index));
      }
      return result;
    }
    const open=await measureWeather(), indoors=await page.evaluate(()=>layerLevels().slice(3));
    await page.click('#wh-window');
    await page.waitForFunction(()=>document.querySelector('#wh-window').getAttribute('aria-pressed')==='false');
    const closed=await measureWeather();
    const changes=closed.map((rms,i)=>20*Math.log10(rms/open[i]));
    console.log('关窗后的录音电平变化（鸟鸣、细雨、风声，dB）',changes.map(db=>db.toFixed(1)));
    assert.ok(changes.every(db=>Number.isFinite(db)&&db < -9),'每种室外声关窗后应明显变轻');
    assert.deepEqual(await page.evaluate(()=>layerLevels().slice(3)),indoors,'窗扇只影响室外声');
    await page.click('#wh-window');
    await page.waitForFunction(()=>windowFilter.frequency.value>7600);
    const reopened=await measureWeather();
    reopened.forEach((rms,i)=>assert.ok(Math.abs(rms/open[i]-1)<.02,'重新开窗恢复原有声量'));
    await page.selectOption('#wh-light','day');
    await page.click('#wh-fire');
    await page.waitForFunction(()=>layerLevels()[4]<.001);
    await page.waitForFunction(()=>!document.querySelector('#wh-motion').textContent);
    await page.click('#wh-window');
    await page.waitForFunction(()=>!document.querySelector('#wh-motion').textContent);
    assert.equal(await page.locator('#wh-window').getAttribute('aria-pressed'),'false');
    await page.click('#wh-action');
    await page.waitForFunction(() => document.querySelector('#wh-mode-label').textContent.includes('专注中'));
    for (const [weather, name] of [['snow','风'], ['clear','鸟'], ['rain','雨']]) {
      await page.selectOption('#wh-weather', weather);
      assert.match(await status.innerText(), new RegExp(name));
      assert.doesNotMatch(await status.innerText(), /钢琴/);
      await page.waitForTimeout(2400);
      assert.ok(await page.evaluate(() => level() > .0001));
      const levels=await page.evaluate(()=>layerLevels());
      const active=['rain','clear','snow'].indexOf(weather);
      assert.ok(levels[active]>.6 && levels.every((v,i)=>i===active||v<.001),'专注时仅当前天气声部有声');
      const focusRms=await page.evaluate(i=>outdoorRms(i),active);
      const openRms=open[['clear','rain','snow'].indexOf(weather)];
      assert.ok(focusRms>0&&focusRms<openRms*.5,'专注时也应保留关窗的隔音效果');
    }
    await page.click('#wh-action');
    assert.match(await status.innerText(), /钢琴/);
    await page.waitForFunction(()=>layerLevels()[3]>.7);
    await toggle.click();
    await page.waitForFunction(() => window.level() < .00005);
    await page.reload();
    await page.selectOption('#wh-weather','snow');
    assert.equal(await toggle.getAttribute('aria-pressed'),'false');
    assert.equal(await page.evaluate(() => !!window.level), false);
    console.log('通过：本地文件发声、三种专注自然声、休息配乐、静音和刷新记忆');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
