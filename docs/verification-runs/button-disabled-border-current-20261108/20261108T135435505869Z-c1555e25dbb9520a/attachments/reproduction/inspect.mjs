import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from '@playwright/test';
import {requireEvidenceContext,evidenceJson,evidenceBytes} from '../../../scripts/evidence.mjs';
requireEvidenceContext();
const native=process.env.BORDER_CDP;
const browser=native?await chromium.connectOverCDP(native):await chromium.launch({headless:true});
const checks=[];const errors=[];let posts=0;
async function style(el){return el.evaluate(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {disabled:e.disabled,ariaDisabled:e.getAttribute('aria-disabled'),borderStyle:s.borderStyle,borderColor:s.borderColor,borderWidth:s.borderWidth,outlineStyle:s.outlineStyle,outlineWidth:s.outlineWidth,outlineColor:s.outlineColor,background:s.backgroundColor,color:s.color,cursor:s.cursor,opacity:s.opacity,width:r.width,height:r.height,x:r.x,y:r.y};});}
function transparent(s){return s==='rgba(0, 0, 0, 0)'||s==='transparent';}
try {
 const context=native?browser.contexts()[0]:await browser.newContext();
 const page=native?context.pages()[0]:await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')posts++;});
 page.setDefaultTimeout(10000);
 if(native){
  const submit=page.locator('.signin-submit');await submit.waitFor();assert(await submit.isDisabled());
  const after=await style(submit);assert.equal(after.borderStyle,'solid');assert(transparent(after.borderColor));
  const old=await page.addStyleTag({content:readFileSync('.local/button-border-20261108/worker-a/refinement.before.css','utf8')});
  await page.waitForFunction(()=>!document.querySelector('.signin-submit').getAnimations().some(a=>a.playState==='running'));
  const before=await style(submit);assert.equal(before.borderStyle,'dashed');
  await old.evaluate(e=>e.remove());
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.signin-submit')).borderColor==='rgba(0, 0, 0, 0)');
  const restored=await style(submit);
  for(const name of ['width','height','x','y','background','color','cursor','opacity','disabled','ariaDisabled','borderWidth'])assert.equal(before[name],restored[name],name);
  checks.push({id:'native-disabled-border-and-geometry',before,after:restored,comparison:'Previous published CSS temporarily appended to same isolated built native page; not an old binary execution.'});
  await evidenceBytes('disabled.png',await submit.screenshot());
  await submit.hover({force:true});const hovered=await style(submit);assert(transparent(hovered.borderColor));assert(await submit.isDisabled());
  checks.push({id:'native-disabled-hover',style:hovered});
  await page.getByRole('textbox',{name:'Tên đăng nhập',exact:true}).fill('layout-probe');
  await page.getByLabel('Mật khẩu',{exact:true}).fill('not-a-login');assert(await submit.isEnabled());
  await page.getByLabel('Mật khẩu',{exact:true}).focus();
  for(let i=0;i<10&&!await submit.evaluate(e=>e===document.activeElement);i++)await page.keyboard.press('Tab');
  assert(await submit.evaluate(e=>e===document.activeElement));const focused=await style(submit);assert.equal(focused.outlineStyle,'solid');assert(parseFloat(focused.outlineWidth)>=2);assert(!transparent(focused.outlineColor));
  checks.push({id:'native-enabled-keyboard-focus',style:focused});await evidenceBytes('keyboard-focus.png',await submit.screenshot());
  await page.getByRole('textbox',{name:'Tên đăng nhập',exact:true}).fill('');await page.getByLabel('Mật khẩu',{exact:true}).fill('');assert(await submit.isDisabled());
  await page.emulateMedia({forcedColors:'active'});const forced=await style(submit);assert.equal(forced.borderStyle,'solid');assert(!transparent(forced.borderColor));assert(forced.disabled);
  checks.push({id:'native-forced-colors',style:forced});await page.emulateMedia({forcedColors:'none'});
  const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio}));
  assert.equal(viewport.width,Number(process.env.BORDER_EXPECT_WIDTH));
  await evidenceBytes('window.png',await page.screenshot());
  assert.equal(posts,0);assert.deepEqual(errors,[]);evidenceJson('results.json',{kind:'actual-built-native',viewport,checks,errors,postRequests:posts});
 }else{
  for(const width of [390,360]){
   await page.setViewportSize({width,height:width===390?844:800});
   for(const route of ['apply','receipt','tracking']){
    await page.goto(process.env.BORDER_WEB_URL+'/#'+route);await page.locator('[data-slot=button]:disabled').first().waitFor();
    const buttons=page.locator('[data-slot=button]:disabled');const styles=[];
    for(let i=0;i<await buttons.count();i++){const s=await style(buttons.nth(i));assert.equal(s.borderStyle,'solid');assert(transparent(s.borderColor));assert(s.disabled);styles.push(s);}
    if(route==='apply')assert.equal(await page.locator('.public-file-control').evaluate(e=>getComputedStyle(e).borderStyle),'dashed');
    checks.push({id:`web-${width}-${route}`,styles});
    if(route==='apply')await evidenceBytes(`web-${width}.png`,await page.screenshot());
   }
  }
  assert.equal(posts,0);assert.deepEqual(errors,[]);evidenceJson('results.json',{kind:'actual-built-next-website',checks,errors,postRequests:posts});
  await browser.close();
 }
 console.log(JSON.stringify({checks:checks.length,errors,postRequests:posts,native:Boolean(native)}));
 process.exit(0);
}catch(e){console.error(e);process.exit(1);}
