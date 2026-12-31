// Goes through the Receipts prompts one at a time: keep it, reject it, or say what should be different.
//   npx tsx scripts/review-prompts.mjs
// Verdicts are saved as they are made in data/prompt-review.json. The program ends when every prompt
// has one, and prints what needs redoing. Rewrite those in receipts/shared/prompts.ts and run it again:
// it only asks about prompts that haven't been kept yet. To show what a rewrite replaced, list it in
// data/prompt-rewrites.json as { "new prompt": { "was": "old prompt", "note": "what they said" } }.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DEFAULT_CATEGORIES, PROMPTS, STYLED } from '../receipts/shared/prompts.ts';

const PORT = Number(process.env.PORT || 4455);
const STATE = process.env.REVIEW_STATE || 'data/prompt-review.json';
const REWRITES = 'data/prompt-rewrites.json';
const LEVELS = ['Easy', 'Embarrassing', 'Deep'];
const load = (file, empty) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : empty);

mkdirSync('data', { recursive: true });
/** Prompt text to { verdict: 'yes' | 'no' | 'change', note }. */
const verdicts = load(STATE, {});
const rewrites = load(REWRITES, {});
const name = (id) => { const { title, emoji } = DEFAULT_CATEGORIES.find((c) => c.id === id); return `${emoji} ${title}`; };
const STYLES = { photo: 'Asks for a photo', quick: 'Quick one', last: 'Comes last' };
const all = [
  ...Object.entries(PROMPTS).flatMap(([id, levels]) => levels.flatMap((list, i) => list.map((text) => ({ text, category: name(id), level: LEVELS[i] })))),
  ...Object.entries(STYLED).flatMap(([style, list]) => list.map(({ categoryId, prompt }) => ({ text: prompt, category: name(categoryId), level: STYLES[style] }))),
].map((p) => ({ ...p, ...rewrites[p.text] }));
// A new round asks again about anything that wasn't kept, unless it is the same round carrying on (--resume).
if (!process.argv.includes('--resume')) for (const { text } of all) if (verdicts[text] && verdicts[text].verdict !== 'yes') delete verdicts[text];
const round = all.filter((p) => !verdicts[p.text]);

function save() {
  writeFileSync(`${STATE}.tmp`, JSON.stringify(verdicts, null, 2));
  renameSync(`${STATE}.tmp`, STATE);
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Prompt review</title>
<style>
*{box-sizing:border-box;margin:0}body{font:17px/1.45 system-ui,sans-serif;background:#120b22;color:#f6f1ff;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;padding:20px}
.bar{width:min(720px,100%);height:8px;border-radius:9px;background:#2c2050;overflow:hidden}.bar i{display:block;height:100%;background:#c6ff3d;transition:width .2s}
.meta{color:#a99ecb;font-size:15px;text-align:center}.card{width:min(720px,100%);background:#fff8e7;color:#231b38;border-radius:18px;padding:clamp(24px,6vw,44px);text-align:center;min-height:210px;display:flex;flex-direction:column;justify-content:center;gap:14px}
.card h1{font-size:clamp(24px,5vw,36px);line-height:1.2;text-wrap:balance}.was{font-size:15px;color:#6b6080}.row{display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
button{font:600 18px system-ui;border:0;border-radius:14px;padding:15px 26px;cursor:pointer;color:#120b22;min-width:120px}button:focus-visible,textarea:focus-visible{outline:3px solid #3ad7ff;outline-offset:2px}
.yes{background:#c6ff3d}.no{background:#ff6b9f}.change{background:#ffc933}.quiet{background:none;color:#a99ecb;font-size:15px;min-width:0;padding:8px 12px}kbd{font:600 13px ui-monospace,monospace;background:#0002;border-radius:5px;padding:2px 7px;margin-left:6px}.quiet kbd{background:#fff2}
form{width:min(720px,100%);display:flex;flex-direction:column;gap:12px}textarea{font:17px system-ui;width:100%;border-radius:12px;border:0;padding:14px;min-height:90px}[hidden]{display:none!important}
</style>
<div class="bar"><i id="bar"></i></div><div class="meta" id="meta" role="status">Loading…</div>
<main class="card" id="card"><h1 id="text"></h1><div class="was" id="was" hidden></div></main>
<div class="row" id="buttons"><button class="yes" id="yes">Keep<kbd>Y</kbd></button><button class="no" id="no">Reject<kbd>N</kbd></button><button class="change" id="change">Change it<kbd>S</kbd></button></div>
<form id="form" hidden><label for="note">What should be different? Or write the prompt yourself.</label><textarea id="note"></textarea><div class="row"><button class="change">Send<kbd>Enter</kbd></button><button type="button" class="quiet" id="cancel">Cancel<kbd>Esc</kbd></button></div></form>
<div class="row" id="more"><button class="quiet" id="undo">Undo<kbd>Backspace</kbd></button><button class="quiet" id="stop">Stop here and redo what I've rejected so far</button></div>
<script>
const $=(id)=>document.getElementById(id);let state=null,busy=false;
const waiting=async(message)=>{$('buttons').hidden=$('more').hidden=$('form').hidden=true;$('was').hidden=true;$('text').textContent=message;$('meta').textContent='';for(;;){await new Promise(r=>setTimeout(r,1500));try{const s=await(await fetch('state')).json();if(!s.over){state=s;return draw()}}catch{}}};
function draw(){const{now,done,total,kept,all,redo}=state;$('bar').style.width=(total?done/total*100:100)+'%';
 if(!now)return waiting(redo?'Round done. '+redo+' to redo: the next round will appear here.':'You said yes to every one. All done!');
 $('buttons').hidden=$('more').hidden=false;$('form').hidden=true;$('text').textContent=now.text;$('meta').textContent=now.category+' · '+now.level+' · '+(done+1)+' of '+total+' this round · '+kept+' of '+all+' kept';
 $('was').hidden=!now.was;$('was').textContent=now.was?'Was: '+now.was+(now.note?' — You said: '+now.note:''):'';$('undo').disabled=!done}
async function send(body){if(busy)return;busy=true;try{const r=await fetch('verdict',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});state=await r.json();draw()}catch{$('meta').textContent="That didn't save. Try again."}busy=false}
const say=(verdict,note)=>state&&state.now&&send({text:state.now.text,verdict,note});
const open=()=>{$('form').hidden=false;$('buttons').hidden=true;$('note').value='';$('note').focus()},shut=()=>{$('form').hidden=true;$('buttons').hidden=false;document.activeElement.blur()};
$('yes').onclick=()=>say('yes');$('no').onclick=()=>say('no');$('change').onclick=open;$('cancel').onclick=shut;$('undo').onclick=()=>send({undo:true});$('stop').onclick=()=>send({stop:true});
$('form').onsubmit=(e)=>{e.preventDefault();const note=$('note').value.trim();if(note){shut();say('change',note)}};
addEventListener('keydown',(e)=>{if(e.repeat||e.ctrlKey||e.metaKey||e.altKey)return;if(!$('form').hidden){if(e.key==='Escape')shut();if(e.key==='Enter'&&!e.shiftKey&&e.target===$('note')){e.preventDefault();$('form').requestSubmit()}return}
 const key=e.key.toLowerCase(),to={y:'yes',n:'no',s:'change',backspace:'undo'}[key];if(to&&!$('buttons').hidden){e.preventDefault();$(to).click()}});
fetch('state').then(r=>r.json()).then(s=>{state=s;draw()});
</script></html>`;

const history = [];
let over = !round.length;
const kept = () => all.filter((p) => verdicts[p.text]?.verdict === 'yes').length;
const rejects = () => all.filter((p) => verdicts[p.text] && verdicts[p.text].verdict !== 'yes');
const status = () => ({ now: over ? null : (round.find((p) => !verdicts[p.text]) ?? null), done: round.filter((p) => verdicts[p.text]).length, total: round.length, kept: kept(), all: all.length, redo: rejects().length, over });

function finish() {
  over = true;
  const left = round.filter((p) => !verdicts[p.text]).length;
  console.log(`Kept ${kept()} of ${all.length}. To redo: ${rejects().length}. Not looked at yet: ${left}.`);
  for (const p of rejects()) console.log(`- [${p.category} / ${p.level}] ${p.text}${verdicts[p.text].note ? `\n    says: ${verdicts[p.text].note}` : ''}`);
  // Long enough for the page to hear about it.
  setTimeout(() => process.exit(0), 600);
}

createServer(async (req, res) => {
  const json = (body) => res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
  if (req.url === '/state') return json(status());
  // Only this page may post, not some other site open in the same browser.
  if (req.url === '/verdict' && req.method === 'POST' && req.headers['content-type'] === 'application/json') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { text, verdict, note, undo, stop } = JSON.parse(raw);
    if (undo) delete verdicts[history.pop()];
    else if (!stop && ['yes', 'no', 'change'].includes(verdict) && round.some((p) => p.text === text)) {
      verdicts[text] = { verdict, ...(note ? { note: String(note).slice(0, 500) } : {}) };
      history.push(text);
    }
    save();
    if (stop || round.every((p) => verdicts[p.text])) finish();
    return json(status());
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`${round.length} prompts to look at: http://localhost:${PORT}`);
  if (over) finish();
});
