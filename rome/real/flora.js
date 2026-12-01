/* Capitolino World · real/flora.js
 * Plants on the open ground of the real scale Rome map (user 2026-11-30: the empty fields need tufts of grass, low
 * Mediterranean shrubs and spring flowers, and the web page must stay light).
 *  - grass tufts, flower clumps (poppy, chamomile, yellow crown daisy, wild mallow) and shrubs (myrtle, rosemary,
 *    broom) grow only on open ground: above the river, off paving, streets, paths and buildings, not on steep slopes
 *  - all of them are instanced (one draw call per kind) and only the ring around the camera is filled: grass to 80 m,
 *    flowers to 110 m, shrubs to 170 m; the ring is refilled when the camera has moved 20 m
 *  - colours follow real/palette.js
 * ?flora=0 turns it off.
 */
(function(){
"use strict";
if(new URLSearchParams(location.search).get("flora")==="0")return;
const TAU=Math.PI*2;
function start(){const R=window.__real,H=window.__gfxHooks,THREE=window.THREE;
 if(!R||!H||!THREE||!R.heightAt||!R.T||!R.T.nx){setTimeout(start,700);return}
 try{install(R,H,THREE)}catch(e){console.warn("[flora]",e)}}
setTimeout(start,1500);

function install(Rm,Hk,THREE){
const scene=Rm.scene||Hk.scene,camera=Hk.camera,T=Rm.T;const soft=!!(window.__gpu&&window.__gpu.soft);
const PAL=window.ROME_PALETTE||{};const lin=h=>new THREE.Color(h).convertSRGBToLinear();
const GRASS=lin(PAL.grass||"#6ccf2e"),LEAF=lin(PAL.leaf||"#3fa83a");
function hash(a,b){let h=(a*374761393+b*668265263)|0;h=(h^(h>>>13))*1274126177|0;return((h^(h>>>16))>>>0)/4294967296}
function rnd(seed){let s=seed>>>0||1;return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296}}

/* ---------- textures: a 2 by 2 atlas drawn once (grass blades, poppies, chamomile, yellow daisies with mallow) ---------- */
const S=512,HS=S/2;const cv=document.createElement("canvas");cv.width=cv.height=S;const x=cv.getContext("2d");x.clearRect(0,0,S,S);
function blades(ox,oy,n,R,hue){/* a fan of blades rising from one root, as a real tussock grows */
 for(let i=0;i<n;i++){const bx=ox+HS/2+(R()-.5)*HS*.28,h=HS*(.3+R()*.62),tip=bx+(R()-.5)*HS*.78*(1.1-h/HS);const w=1.4+R()*2.2;
  const g=x.createLinearGradient(0,oy+HS,0,oy+HS-h);const l=hue?hue(R):[78+R()*40,150+R()*40,45+R()*25];
  g.addColorStop(0,`rgb(${l[0]*.78|0},${l[1]*.78|0},${l[2]*.78|0})`);g.addColorStop(1,`rgb(${Math.min(255,l[0]*1.25)|0},${Math.min(255,l[1]*1.1)|0},${l[2]|0})`);
  x.fillStyle=g;x.beginPath();x.moveTo(bx-w,oy+HS);x.quadraticCurveTo((bx+tip)/2,oy+HS-h*.55,tip,oy+HS-h);x.quadraticCurveTo((bx+tip)/2+w*.4,oy+HS-h*.55,bx+w,oy+HS);x.fill()}}
function heads(ox,oy,n,R,draw){for(let i=0;i<n;i++){const bx=ox+24+R()*(HS-48),by=oy+HS*(.12+R()*.45);
  x.strokeStyle="rgb(70,130,40)";x.lineWidth=2;x.beginPath();x.moveTo(bx,by);x.quadraticCurveTo(bx+(R()-.5)*20,(by+oy+HS)/2,bx+(R()-.5)*10,oy+HS);x.stroke();draw(bx,by,R)}}
{const R=rnd(11);blades(0,0,70,R)}
{const R=rnd(12);blades(HS,0,34,R);heads(HS,0,9,R,(bx,by,R)=>{const r=9+R()*6;/* 박람회 복사본 석희 12/1 19시 37분: 검붉은 양귀비가 점처럼 징그러움. 연분홍 연보라 들꽃, 검은 가운데 없음 */const pk=R()<.5;x.fillStyle=pk?`rgb(${238+R()*14|0},${196+R()*20|0},${210+R()*20|0})`:`rgb(${205+R()*20|0},${190+R()*20|0},${236+R()*14|0})`;
  for(let k=0;k<4;k++){const a=k/4*TAU+R()*.3;x.beginPath();x.ellipse(bx+Math.cos(a)*r*.45,by+Math.sin(a)*r*.45,r*.62,r*.5,a,0,TAU);x.fill()}x.fillStyle="#f3df8a";x.beginPath();x.arc(bx,by,r*.22,0,TAU);x.fill()})}
{const R=rnd(13);blades(0,HS,34,R);heads(0,HS,14,R,(bx,by,R)=>{const r=6+R()*4;x.fillStyle="#f6f4ea";for(let k=0;k<12;k++){const a=k/12*TAU;x.beginPath();x.ellipse(bx+Math.cos(a)*r*.7,by+Math.sin(a)*r*.7,r*.55,r*.2,a,0,TAU);x.fill()}
  x.fillStyle="#f2c21b";x.beginPath();x.arc(bx,by,r*.38,0,TAU);x.fill()})}
{const R=rnd(14);blades(HS,HS,34,R);heads(HS,HS,13,R,(bx,by,R)=>{const purple=R()<.4;const r=7+R()*5;x.fillStyle=purple?`rgb(${170+R()*30|0},${80+R()*30|0},${190+R()*30|0})`:`rgb(255,${200+R()*40|0},${20+R()*30|0})`;
  const np=purple?5:13;for(let k=0;k<np;k++){const a=k/np*TAU;x.beginPath();x.ellipse(bx+Math.cos(a)*r*.6,by+Math.sin(a)*r*.6,r*(purple?.55:.5),r*(purple?.4:.18),a,0,TAU);x.fill()}
  x.fillStyle=purple?"#f4e9f4":"#d88a0c";x.beginPath();x.arc(bx,by,r*.3,0,TAU);x.fill()})}
const atlas=new THREE.CanvasTexture(cv);atlas.encoding=THREE.sRGBEncoding;atlas.anisotropy=4;
/* shrub leaves: small dense leaves, nearly opaque with a ragged edge */
const lc=document.createElement("canvas");lc.width=lc.height=256;{const y=lc.getContext("2d");const R=rnd(21);y.clearRect(0,0,256,256);
 for(let k=0;k<1400;k++){const px=8+R()*240,py=8+R()*240,dx=(px-128)/120,dy=(py-128)/120;if(dx*dx+dy*dy>.92+R()*.12)continue;const v=R();
  y.fillStyle=`rgb(${45+v*40|0},${95+v*60|0},${35+v*25|0})`;y.save();y.translate(px,py);y.rotate(R()*TAU);y.beginPath();y.ellipse(0,0,4+R()*3,1.6+R(),0,0,TAU);y.fill();y.restore()}}
const leafTex=new THREE.CanvasTexture(lc);leafTex.encoding=THREE.sRGBEncoding;

/* ---------- geometry ---------- */
function cross(w,h,cell,n){const gs=[];for(let k=0;k<n;k++){const g=new THREE.PlaneGeometry(w,h);g.translate(0,h/2,0);g.rotateY(k/n*Math.PI+.3);
  const uv=g.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,(cell%2)*.5+uv.getX(i)*.5,(cell<2?.5:0)+uv.getY(i)*.5);
  const nr=g.attributes.normal;for(let i=0;i<nr.count;i++)nr.setXYZ(i,0,1,0);gs.push(g);
  /* the back side as its own faces with the normal still up, so a card seen from behind is lit like the meadow, not black */
  const b=g.clone();const ix=b.index.array.slice();for(let i=0;i<ix.length;i+=3){const t=ix[i+1];ix[i+1]=ix[i+2];ix[i+2]=t}b.setIndex(Array.from(ix));gs.push(b)}
 return THREE.BufferGeometryUtils.mergeBufferGeometries(gs,false)}
function shrubGeo(){const R=rnd(5);const gs=[];
 const core=new THREE.IcosahedronGeometry(1,2);{const p=core.attributes.position;for(let i=0;i<p.count;i++){let X=p.getX(i),Y=p.getY(i),Z=p.getZ(i);const f=1+.18*Math.sin(X*4.1)*Math.sin(Y*3.7+1)*Math.sin(Z*4.3+2);
  p.setXYZ(i,X*f*.5,Math.max(-.1,Y*.42*f)+.5,Z*f*.5)}core.computeVertexNormals();}
 const c=core.toNonIndexed();c.deleteAttribute("uv");{const n=c.attributes.position.count,a=new Float32Array(n*2).fill(.5);c.setAttribute("uv",new THREE.BufferAttribute(a,2))}
 const cn=c.attributes.position.count,col=new Float32Array(cn*3);for(let i=0;i<cn;i++){const t=Math.min(1,Math.max(0,c.attributes.position.getY(i)/1.3));const f=.3+.35*t;col[i*3]=f;col[i*3+1]=f;col[i*3+2]=f}
 c.setAttribute("color",new THREE.BufferAttribute(col,3));gs.push(c);
 for(let k=0;k<20;k++){const sz=.6+R()*.45;const g=new THREE.PlaneGeometry(sz,sz);g.rotateX((R()-.5)*1.6);g.rotateY(R()*TAU);const a=R()*TAU,r=.25+R()*.4,yy=.3+R()*.75;g.translate(Math.cos(a)*r*(1.1-yy*.4),yy,Math.sin(a)*r*(1.1-yy*.4));
  const gn=g.toNonIndexed();const n=gn.attributes.position.count;gn.setAttribute("color",new THREE.BufferAttribute(new Float32Array(n*3).fill(1),3));
  const nr=gn.attributes.normal,p=gn.attributes.position;for(let i=0;i<n;i++){const v=new THREE.Vector3(p.getX(i),p.getY(i)-.5,p.getZ(i)).normalize();nr.setXYZ(i,v.x,v.y*.6+.4,v.z)}gs.push(gn)}
 return THREE.BufferGeometryUtils.mergeBufferGeometries(gs,false)}

/* ---------- materials ---------- */
const cardMat=new THREE.MeshLambertMaterial({map:atlas,alphaTest:.5});cardMat.color.setRGB(GRASS.r*.85/.09,GRASS.g*.85/.45,GRASS.b*.85/.025);/* blades average about (.07,.43,.025) linear: land on the meadow colour, a little lighter */
const flowerMat=new THREE.MeshLambertMaterial({map:atlas,alphaTest:.5});
const shrubMat=new THREE.MeshLambertMaterial({map:leafTex,alphaTest:.45,side:THREE.DoubleSide,vertexColors:true});shrubMat.color.setRGB(LEAF.r*.9/.045,LEAF.g*.9/.2,LEAF.b*.9/.03);
[cardMat,flowerMat,shrubMat].forEach(m=>{m.userData.flora=1});

const KINDS=[
 {name:"grass",geo:cross(.7,.5,0,3),mat:cardMat,R:soft?50:80,dens:soft?.06:.14,size:[.6,1.15],patch:.22},
 {name:"poppy",geo:cross(.8,.7,1,2),mat:flowerMat,R:110,dens:.011,size:[.8,1.25],patch:.55,cluster:1},
 {name:"chamomile",geo:cross(.8,.6,2,2),mat:flowerMat,R:110,dens:.011,size:[.8,1.25],patch:.55,cluster:2},
 {name:"daisy",geo:cross(.8,.65,3,2),mat:flowerMat,R:110,dens:.011,size:[.8,1.25],patch:.55,cluster:3},
 {name:"shrub",geo:shrubGeo(),mat:shrubMat,R:170,dens:.0045,size:[.7,1.7],patch:.3,shrub:1}];
const MAXN=k=>Math.ceil(Math.PI*k.R*k.R*k.dens*1.3)+50;
for(const k of KINDS){const im=new THREE.InstancedMesh(k.geo,k.mat,MAXN(k));im.count=0;im.frustumCulled=false;im.castShadow=!!k.shrub;im.receiveShadow=true;
 im.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(MAXN(k)*3).fill(1),3);im.userData.flora=1;scene.add(im);k.im=im}

/* ---------- where plants may grow ---------- */
let terr=null;scene.traverse(o=>{if(!terr&&o.isMesh&&o.material&&o.material.vertexColors&&o.geometry&&o.geometry.attributes.position&&o.geometry.attributes.position.count===T.nx*T.nz)terr=o});
const tcol=terr&&terr.geometry.attributes.color;
/* 박람회 복사본 석희 12/1 19시 38분: 신전 광장, 포룸 포장, 길 위에 풀과 꽃이 박힘. 지형과 풀을 뺀 도시 전체를 위에서 한 번 찍어(2048 칸, 약 1.3 m) 무엇이든 덮인 자리는 심지 않음 */
let MK=null;const MN=2048;
function buildMask(){try{const Rr=Rm.renderer;if(!Rr)return;const W=T.step*(T.nx-1),D=T.step*(T.nz-1),x0=T.x0,z0=T.z0;
 const rt=new THREE.WebGLRenderTarget(MN,MN);const cam=new THREE.OrthographicCamera(-W/2,W/2,D/2,-D/2,1,6000);cam.up.set(0,0,-1);cam.position.set(x0+W/2,3000,z0+D/2);cam.lookAt(x0+W/2,0,z0+D/2);cam.updateMatrixWorld(true);
 const hid=[];scene.traverse(o=>{if(!o.visible)return;if(o===terr||o.userData.flora||o.isSkinnedMesh||o.isSprite||o.isPoints||o.isLine){o.visible=false;hid.push(o);return}if(o.isMesh&&o.material&&(o.material.side===THREE.BackSide||/sky|cloud|water/i.test((o.name||"")+(o.material.name||"")))){o.visible=false;hid.push(o)}});
 const pp=scene.position.clone(),pr=scene.rotation.clone(),par=scene.parent;const S2=scene.isScene?scene:new THREE.Scene();if(par&&!scene.isScene)par.remove(scene);if(S2!==scene)S2.add(scene);scene.position.set(0,0,0);scene.rotation.set(0,0,0);scene.updateMatrixWorld(true);
 const ov=S2.overrideMaterial;S2.overrideMaterial=new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide});
 const oldRT=Rr.getRenderTarget(),cc=new THREE.Color();Rr.getClearColor(cc);const ca=Rr.getClearAlpha(),sh=Rr.shadowMap.autoUpdate;Rr.shadowMap.autoUpdate=false;
 Rr.setRenderTarget(rt);Rr.setClearColor(0x000000,1);Rr.clear();Rr.render(S2,cam);const px=new Uint8Array(MN*MN*4);Rr.readRenderTargetPixels(rt,0,0,MN,MN,px);
 Rr.setRenderTarget(oldRT);Rr.setClearColor(cc,ca);Rr.shadowMap.autoUpdate=sh;S2.overrideMaterial=ov;
 if(S2!==scene)S2.remove(scene);if(par&&!scene.isScene)par.add(scene);scene.position.copy(pp);scene.rotation.copy(pr);scene.updateMatrixWorld(true);hid.forEach(o=>o.visible=true);rt.dispose();
 const m=new Uint8Array(MN*MN);let n=0;for(let i=0;i<MN*MN;i++)if(px[i*4]>40){m[i]=1;n++}
 if(n>MN*MN*.9){console.warn("[flora] mask ignored, all covered");return}MK={m,x0,z0,W,D};console.log("[flora] mask",(n/(MN*MN)*100).toFixed(1)+"% covered")}catch(e){console.warn("[flora] mask",e)}}
function covered(xw,zw){if(!MK)return false;const i=Math.floor((xw-MK.x0)/MK.W*MN),j=Math.floor((MK.z0+MK.D-zw)/MK.D*MN);for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){const ii=i+a,jj=j+b;if(ii<0||jj<0||ii>=MN||jj>=MN)continue;if(MK.m[jj*MN+ii])return true}return false}
/* 박람회 복사본 석희 12/1 19시 50분, 19시 55분: 전성기 로마 도심에는 잔디 들판이 없음. 기록된 건물 둘레 60 m 안은 풀 꽃 덤불을 심지 않고 근교에만 남김 (도심 땅을 돌길로 바꾸는 것은 로마 정본에서 고치는 중, 받으면 다시 옮김) */
let UG=null;function urban(xw,zw){if(!UG){UG=new Map();for(const b of (Rm.Z&&Rm.Z.buildings)||[]){const r=Math.max(b.L||b.D||40,b.W||b.D||30)/2+60;for(let i=Math.floor((b.cx-r)/32);i<=Math.floor((b.cx+r)/32);i++)for(let j=Math.floor((b.cz-r)/32);j<=Math.floor((b.cz+r)/32);j++){const k=i*100003+j;let c=UG.get(k);if(!c)UG.set(k,c=[]);c.push([b.cx,b.cz,r])}}}
 const l=UG.get(Math.floor(xw/32)*100003+Math.floor(zw/32));if(l)for(const q of l)if(Math.hypot(xw-q[0],zw-q[1])<q[2])return true;return false}
let SG=null;function open(xw,zw){if(covered(xw,zw)||urban(xw,zw))return null;const h=Rm.heightAt(xw,zw);if(h<8.6)return null;
 if(tcol){const i=Math.round((xw-T.x0)/T.step),j=Math.round((zw-T.z0)/T.step);if(i<0||j<0||i>=T.nx||j>=T.nz)return null;const q=j*T.nx+i;const r=tcol.getX(q),g=tcol.getY(q);if(r/Math.max(g,.001)>1.22)return null}
 const sl=Math.abs(Rm.heightAt(xw+2,zw)-Rm.heightAt(xw-2,zw))+Math.abs(Rm.heightAt(xw,zw+2)-Rm.heightAt(xw,zw-2));if(sl>5)return null;
 if(Rm.standAt){const s=Rm.standAt(xw,zw,h+40);if(s>h+.03)return null}
 /* 박람회 복사본 석희 12/1 19시 38분: 신전 앞 포장 바닥 위에 풀과 꽃이 박힘. 포장, 광장, 건물 바닥(SURF) 안이면 심지 않음. 둘레 1.5 m 여유 */
 if(Rm.SURF&&Rm.rectIn){if(!SG){SG=new Map();for(const o of Rm.SURF.concat(window.__paved||[])){const r=Math.hypot(o.L,o.W)/2+2;for(let i=Math.floor((o.cx-r)/16);i<=Math.floor((o.cx+r)/16);i++)for(let j=Math.floor((o.cz-r)/16);j<=Math.floor((o.cz+r)/16);j++){const k=i*100003+j;let c=SG.get(k);if(!c)SG.set(k,c=[]);c.push(o)}}}
  const l=SG.get(Math.floor(xw/16)*100003+Math.floor(zw/16));if(l)for(const o of l){if(o.top<h-1.5)continue;if(Rm.rectIn(o,xw,zw)||Rm.rectIn({cx:o.cx,cz:o.cz,a:o.a,L:o.L+3,W:o.W+3},xw,zw))return null}}
 if(Rm.blocked&&Rm.blocked(xw,zw,h+.3))return null;
 if(window.__sacraNew&&window.__sacraNew.dist&&window.__sacraNew.dist(xw,zw)<5)return null;
 return h}
/* per 16 m cell, cached: the candidate spots of each kind */
const CELL=16,cache=new Map();
/* cells are worked out a few at a time (4 ms a frame), nearest first, so a jump to a new place never stalls a frame */
const want=new Map();
function cellGet(ci,cj){const c=cache.get(ci+","+cj);if(c)return c;want.set(ci+","+cj,[ci,cj]);return null}
function cellPts(ci,cj){const key=ci+","+cj;let c=cache.get(key);if(c)return c;c=KINDS.map(()=>[]);
 const R0=rnd(hash(ci,cj)*4294967296);
 KINDS.forEach((k,ki)=>{const n=Math.round(CELL*CELL*k.dens*(.5+R0()));
  for(let t=0;t<n;t++){let xw=ci*CELL+R0()*CELL,zw=cj*CELL+R0()*CELL;
   /* slow patches: flowers and shrubs gather in drifts instead of a uniform sprinkle */
   const p=hash(Math.floor(xw/37)+ki*101,Math.floor(zw/37)-ki*57);if(p<k.patch)continue;
   const h=open(xw,zw);if(h==null)continue;const s=k.size[0]+R0()*(k.size[1]-k.size[0]);
   c[ki].push([xw,h-.05,zw,R0()*TAU,s,.85+R0()*.3])}});
 cache.set(key,c);if(cache.size>2500){for(const kk of cache.keys()){cache.delete(kk);if(cache.size<1800)break}}return c}
const M=new THREE.Matrix4(),Q=new THREE.Quaternion(),V=new THREE.Vector3(),Sc=new THREE.Vector3(),Y=new THREE.Vector3(0,1,0),C=new THREE.Color();
let lx=1e9,lz=1e9;
function refill(){const cx=camera.position.x,cz=camera.position.z;lx=cx;lz=cz;
 const agl=camera.position.y-Rm.heightAt(cx,cz);
 KINDS.forEach((k,ki)=>{const im=k.im;let n=0;const lim=im.instanceMatrix.count;
  if(agl>120){im.count=0;im.visible=false;return}
  const r=k.R,c0=Math.floor((cx-r)/CELL),c1=Math.floor((cx+r)/CELL),d0=Math.floor((cz-r)/CELL),d1=Math.floor((cz+r)/CELL);
  for(let ci=c0;ci<=c1&&n<lim;ci++)for(let cj=d0;cj<=d1&&n<lim;cj++){const cc=cellGet(ci,cj);if(!cc)continue;const pts=cc[ki];
   for(const q of pts){const dx=q[0]-cx,dz=q[2]-cz,d=Math.hypot(dx,dz);if(d>r)continue;const f=Math.min(1,(r-d)/(r*.25));
    Q.setFromAxisAngle(Y,q[3]);V.set(q[0],q[1],q[2]);const s=q[4]*f;Sc.set(s,s*(k.shrub?.8+.4*q[5]:1),s);M.compose(V,Q,Sc);im.setMatrixAt(n,M);
    C.setScalar(q[5]);im.setColorAt(n,C);if(++n>=lim)break}}
  im.count=n;im.visible=n>0;im.instanceMatrix.needsUpdate=true;if(im.instanceColor)im.instanceColor.needsUpdate=true})}
function tick(){const p=camera.position;
 if(want.size){const t0=performance.now();const l=[...want.values()].sort((a,b)=>Math.hypot(a[0]*CELL-p.x,a[1]*CELL-p.z)-Math.hypot(b[0]*CELL-p.x,b[1]*CELL-p.z));let done=0;
  for(const [ci,cj] of l){cellPts(ci,cj);want.delete(ci+","+cj);done++;if(performance.now()-t0>4)break}
  if(!want.size||done>12){want.clear();refill()}}
 else if(Math.hypot(p.x-lx,p.z-lz)>20)refill();requestAnimationFrame(tick)}
refill();requestAnimationFrame(tick);/* 위에서 찍는 덮개 판은 지형을 못 골라 전부 덮임으로 나와 끔 (건물 둘레 60 m 제외로 충분, 휴대폰 부담도 없앰). 필요하면 ?floramask=1 */if(new URLSearchParams(location.search).get("floramask")==="1")for(const t of[3000,20000])setTimeout(()=>{buildMask();if(MK){cache.clear();want.clear();refill()}},t);window.__floraMask=()=>MK;window.__floraBuild=()=>{buildMask();return MK?1:0};
window.__flora={kinds:KINDS.map(k=>k.name),count:()=>KINDS.map(k=>k.im.count),refill};
}
})();
