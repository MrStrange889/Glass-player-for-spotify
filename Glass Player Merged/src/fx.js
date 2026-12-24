// The effects engine: draws every desktop effect with WebGL2 on one see-through canvas.
// Used by the desktop effects, the look studio preview and the stage. The caller owns the loop.
//   const fx = FX.create(canvas); fx.set(settings.fx); fx.colors([...]); fx.frame(audio, timeMs)
// Light is added up in high range in "scene", blurred for the glow, then turned into
// premultiplied colour so it sits well on dark and on bright wallpapers.
window.FX = (function () {
  const IDS = Object.keys(LOOKS.EFFECTS);
  const BINS = 48;
  const WAVE = 192; // points across after smoothing
  const ROWS = 32; // how many past waves are kept for the echoes

  // ---------------------------------------------------------------- shaders
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(std140) uniform G { vec4 g0; vec4 g1; vec4 g2; vec4 g3; vec4 C[6]; };
#define R g0.xy
#define U g0.z
#define T g0.w
#define BASS g1.x
#define MID g1.y
#define TREB g1.z
#define PULSE g1.w
#define LEVEL g2.x
#define DROP g2.y
#define STR g2.z
#define FLOW g2.w
#define SHIFT g3.x
const float PI = 3.14159265;
float h1(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float pn(vec2 p,float w){ vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.); float a=mod(i.x,w),b=mod(i.x+1.,w);
  return mix(mix(h2(vec2(a,i.y)),h2(vec2(b,i.y)),f.x),mix(h2(vec2(a,i.y+1.)),h2(vec2(b,i.y+1.)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.3; a*=.5; } return s; }
vec3 pal(float t){ t=fract(t+SHIFT)*6.; int i=int(t); float f=fract(t); f=f*f*(3.-2.*f); return mix(C[i%6].rgb,C[(i+1)%6].rgb,f); }
vec3 enc(vec3 c){ return -log(1.-min(c*c,.985)); }
vec4 clip(vec2 p){ return vec4(p.x/R.x*2.-1.,1.-p.y/R.y*2.,0,1); }
`;
  const QUAD = `uniform vec4 Q; out vec2 P,V;
void main(){ V=vec2(gl_VertexID&1,gl_VertexID>>1); P=Q.xy+V*Q.zw; gl_Position=clip(P); }`;
  const FULL = `out vec2 V; void main(){ V=vec2(gl_VertexID&1,gl_VertexID>>1)*2.; gl_Position=vec4(V*2.-1.,0,1); }`;
  const F = `in vec2 P,V; out vec4 o; uniform vec4 K;\n`;

  const SH = {
    // ---- soft layer (drawn small, it's all smooth light)
    edge: [
      QUAD,
      F + `uniform sampler2D tBins; uniform vec4 E; // E: how much on the left, top, right, bottom
// a strand where the noise passes one half, never thinner than a pixel
float strand(float n,float w){ float p=max(w,fwidth(n)*1.3); n=(n-.5)/p; return exp(-n*n)*w/p; }
void main(){
  float rr=K.y; vec2 c=P-clamp(P,vec2(rr),R-rr), a=abs(c);
  vec2 L=R-2.*rr; float La=1.5708*rr, per=2.*(L.x+L.y)+4.*La, s, d;
  if(a.x>0.&&a.y>0.){
    vec2 n=a/rr; n*=n; n*=n*n; n*=n; d=rr-rr*pow(n.x+n.y,1./12.);
    float k=2./PI*La;
    if(c.x>0.&&c.y<0.) s=L.x+k*atan(c.x,-c.y);
    else if(c.x>0.) s=L.x+La+L.y+k*atan(c.y,c.x);
    else if(c.y>0.) s=2.*L.x+2.*La+L.y+k*atan(-c.x,c.y);
    else s=2.*L.x+3.*La+2.*L.y+k*atan(-c.y,-c.x);
  } else {
    d=rr-max(a.x,a.y);
    if(c.y<0.) s=P.x-rr; else if(c.x>0.) s=L.x+La+P.y-rr;
    else if(c.y>0.) s=L.x+2.*La+L.y+R.x-rr-P.x; else s=2.*L.x+3.*La+L.y+R.y-rr-P.y;
  }
  float x=clamp(d/rr,0.,1.), u=s/per;
  float N=floor(per/(rr*3.2))*4.;                     // whole number of waves, so the loop closes
  float p=u*N, f=FLOW;
  float w=pn(vec2(p*.5+f*.35,x*1.6-f*.22),N*.5), w2=pn(vec2(p-f*.5,x*2.4+f*.3+w*2.),N);
  float bin=texture(tBins,vec2(abs(fract(u*3.)*2.-1.)*.9+.04,.25)).r;
  float sw=smoothstep(.3,.85,w), h=.045+.34*sw*(.45+w2*.75)+BASS*.2*w+PULSE*.06+bin*.08*w2+DROP*.2;
  h*=.62+.55*STR;
  float body=exp(-x/(h*.42))*.8;
  float dv=x-h; float surf=exp(-abs(dv)/(dv>0.?.05:.018+.05*w2))*(.12+.95*w2*w2)*smoothstep(.02,.16,h);
  // long silky strands that run with the flow
  float r1=strand(pn(vec2(p*.5+w*1.3-f*.6,x*4.6/(h+.25)+w2*1.6-f*.25),N*.5),.056);
  float r2=strand(pn(vec2(p+w2*1.2+f*.8,x*6.4/(h+.25)-w*2.4+f*.2),N),.042);
  float r3=strand(pn(vec2(p*1.5-w*2.-f*1.3,x*3.2/(h+.2)+w*2.),N*1.5),.032);
  float fil=r1*.75+r2*.85+r3*.7;
  float inside=smoothstep(h*1.7,h*.35,x);
  float rim=exp(-x*rr/(U*(3.5+6.*PULSE)));
  vec3 c1=pal(u*2.+w*.35+T*.02), c2=pal(u*2.+.33+w2*.4-T*.015);
  vec3 l=c1*body*(.38+.5*w+.7*PULSE)+mix(c2,vec3(1),.06)*surf*(.5+1.1*PULSE);
  l+=mix(c1,c2,w2)*fil*inside*(.55+1.3*BASS+TREB*.5);
  l+=(c2+.07)*rim*(.3+.75*PULSE);
  vec4 e=vec4(P,R-P)/(rr*.4); e=exp(min(min(e.x,e.y),min(e.z,e.w))-e);
  l*=pow(1.-x,1.4)*K.x*dot(e,E)/dot(e,vec4(1));
  o=vec4(l,0.);
}`,
    ],
    aurora: [
      QUAD,
      F + `uniform sampler2D tBins;
void main(){
  float H=K.y; float y=P.y/H, x0=P.x/H; vec3 l=vec3(0);
  for(int i=0;i<4;i++){
    float fi=float(i), t=T*(.035+.012*fi);
    float x=x0*(1.-.1*fi)+fi*5.7;
    float fold=vn(vec2(x*1.7+t*1.3,fi+t*2.));
    float y0=.2+.14*fi+.42*(vn(vec2(x*.95-t*1.7,fi*3.+t))-.5)+.09*sin(x*3.4+fold*5.+t*6.)+.02*sin(x*13.+t*19.)+BASS*.05+DROP*.12;
    float sx=x+.3*fold+.05*sin(x*6.+t*9.);
    float ray=vn(vec2(sx*19.,t*5.+fi))*.5+vn(vec2(sx*53.+t*4.,t*7.))*.3+vn(vec2(sx*6.-t*3.,fi))*.2;
    ray=pow(ray,2.6)*3.1;
    float b=texture(tBins,vec2(fract(sx*.31)*.9+.05,.25)).r;
    float d=y0-y;
    float up=exp(-max(d,0.)*(8.5-4.5*min(ray,1.)-1.4*b))*smoothstep(-.03,.07+.05*fold,d);
    float hem=exp(-pow((d-.05)*20.,2.))*.3;
    float I=(up+hem)*(.1+ray*(1.+1.5*b))*(.45+.55*fold*2.)*smoothstep(0.,.22,vn(vec2(x*.9+t*3.,fi*9.))-.18);
    vec3 a=pal(fi*.17+x*.06+T*.012), c=pal(fi*.17+.38+x*.05);
    l+=mix(a,c,smoothstep(.02,.4,d))*I*(.72-.1*fi);
  }
  l*=smoothstep(1.,.55,y)*K.x*(.55+.6*LEVEL+.35*PULSE+DROP*.6);
  o=vec4(l,0.);
}`,
    ],
    wash: [
      QUAD,
      F + `void main(){
  vec2 q=P/min(R.x,R.y), e=abs(P/R*2.-1.);
  float a=vn(q*1.3+vec2(T*.05,-T*.03)), b=vn(q*1.7-vec2(T*.04,T*.045)+a*1.4);
  float edge=mix(.045,1.,smoothstep(.1,1.25,length(e*e)));
  vec3 c=mix(pal(T*.01+a*.12),pal(.4+T*.007+b*.12),smoothstep(.15,.85,b))+.02;
  float k=K.x*edge*(.5+.8*a);
  o=vec4(c*k*(.075+.085*BASS+.03*PULSE+.1*DROP), k*.07);
}`,
    ],
    smoke: [
      QUAD,
      F + `void main(){ // K: strength, clock, height
  float up=(R.y-P.y)/K.z, x=P.x/K.z;
  float top=smoothstep(1.,.55,up), thin=exp(-up*(3.3-1.3*LEVEL-DROP))*top*top; if(thin<.00002){ o=vec4(0); return; }
  vec2 q=vec2(x*1.9,up*1.7-K.y*.15);
  vec2 b=vec2(fbm(q+vec2(0,K.y*.05)),fbm(q+vec2(5.2,1.3-K.y*.04)));
  float n=fbm(q+b*1.9), curl=smoothstep(.36,.74,n), body=curl*curl*thin*(.75+.5*PULSE);
  vec3 c=mix(pal(b.x*1.1+T*.012),pal(b.y*1.1+.4),smoothstep(.3,.7,n));
  o=vec4((c+.03)*body*K.x*(.5+.9*n),body*.4*min(K.x,1.));
}`,
    ],
    // ---- sharp layer
    comets: [
      QUAD,
      F + `void main(){ // K: strength, clock, tail
  vec4 e=vec4(P,R-P); float ed=min(min(e.x,e.y),min(e.z,e.w)), per=2.*(R.x+R.y); vec3 l=vec3(0);
  float s=ed==e.y?P.x:ed==e.z?R.x+P.y:ed==e.w?R.x+R.y+e.z:2.*R.x+R.y+e.w;     // once round the screen
  for(int i=0;i<2;i++){
    float fi=float(i), back=mod(fract(K.y+fi*.5)*per-s,per), tail=exp(-back/K.z)*smoothstep(0.,14.*U+ed*2.2,back);
    float h=min(back,per-back), head=exp(-sqrt(h*h+ed*ed*1.7)/(11.*U));
    float grain=.6+.8*vn(vec2(back/(7.*U)-T*9.,ed/(3.*U)+fi*9.));             // the tail breaks up into sparks
    vec3 c=pal(fi*.5+back/per*1.6);
    l+=mix(c,vec3(1),.45*tail)*tail*exp(-ed/(5.*U))*2.1*grain+c*tail*exp(-ed/(26.*U))*.55+mix(c,vec3(1),.6)*head*4.2;
  }
  o=vec4(l*K.x*(.75+.7*PULSE+DROP),0.);
}`,
    ],
    frames: [
      QUAD,
      F + `uniform vec4 S[6]; // how far in, brightness, width, colour
void main(){
  vec3 l=vec3(0); vec2 h=R*.5;
  for(int i=0;i<6;i++){
    vec4 s=S[i]; if(s.y<=0.) continue;
    float r=20.*U+s.x*.45; vec2 q=abs(P-h)-(h-s.x-r); float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r, a=abs(d)/s.z;
    vec3 c=pal(s.w+(P.x+P.y)/(R.x+R.y)*.4);
    l+=(mix(c,vec3(1),.4)*exp(-a*a)*2.2+c*exp(-a*.5)*.24+c*step(0.,d)*exp(-d/(s.z*16.))*.2)*s.y;
  }
  o=vec4(l*K.x,0.);
}`,
    ],
    bokeh: [
      `uniform vec4 K; out vec2 q; flat out vec4 c; // K: strength, clock
void main(){
  float i=float(gl_InstanceID), dp=h1(i*3.3+2.), sz=U*mix(30.,118.,dp*dp)*(1.+.12*PULSE); vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  vec2 way=vec2(h1(i*7.1)-.5,h1(i*5.7+3.)-.66)*.028;
  vec2 p=fract(vec2(h1(i*1.9+.7),h1(i*4.3+9.))+way*K.y+.012*sin(vec2(K.y*.23+i,K.y*.19+i*2.)))*1.26-.13;
  float side=smoothstep(.2,1.05,length((p-.5)*2.)), swell=.55+.45*sin(K.y*.45+i*2.4);
  q=v*1.04; c=vec4(mix(pal(h1(i*2.7)),vec3(1),.12),K.x*(.3+.7*swell)*(.3+.7*side)*(1.-.5*dp)*(.75+.8*PULSE));
  gl_Position=clip(p*R+q*sz);
}`,
      `in vec2 q; flat in vec4 c; out vec4 o;
void main(){ float r=length(q), a=smoothstep(1.,.95,r); if(a<=0.) discard;
  o=vec4(c.rgb*a*c.a*(.09+.07*r*r+.3*smoothstep(.84,.97,r)),0.); }`,
    ],
    sparkles: [
      `uniform vec4 K; out vec2 q; flat out vec4 c; // K: strength, clock
void main(){
  float i=float(gl_InstanceID), dp=h1(i*2.3+4.), ph=h1(i*3.9)+K.y*mix(.012,.045,dp), f=fract(ph); vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  float tw=pow(max(sin(K.y*(1.3+1.8*dp)+i*2.1),0.),4.), hot=step(.62,h1(i*6.1+floor(T*4.+h1(i))))*TREB; // cymbals light up some of them
  float b=(.1+tw+1.5*hot)*smoothstep(0.,.1,f)*smoothstep(1.,.85,f), sz=U*mix(9.,25.,dp)*(.7+.7*tw+.5*hot);
  q=v; c=vec4(mix(pal(h1(i*5.1)),vec3(1),.2+.35*tw),b*K.x);
  gl_Position=clip(vec2(h1(i*1.7+floor(ph)*.37)+.008*sin(K.y*.7+i),1.03-f*1.06)*R+v*sz);
}`,
      `in vec2 q; flat in vec4 c; out vec4 o;
void main(){ vec2 a=abs(q); float r=length(q), fade=smoothstep(1.,.3,r);
  float ray=exp(-a.x*22.)*exp(-a.y*4.)+exp(-a.y*22.)*exp(-a.x*4.);
  o=vec4(c.rgb*c.a*fade*(exp(-r*r*70.)*2.6+exp(-r*6.)*.35+ray*.9),0.); }`,
    ],
    confetti: [
      `uniform vec4 K; uniform vec4 I; out vec2 q; flat out vec4 c; flat out float tilt; // I: age, seed
void main(){
  int id=gl_InstanceID; float i=float(id)+I.y*977., t=max(I.x-.12*h1(i*8.8),0.), life=2.7+1.7*h1(i*7.7), m=min(R.x,R.y), side=(id&1)==0?1.:-1.;
  vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; q=v; c=vec4(0); tilt=0.; gl_Position=vec4(2,2,2,1);
  if(I.x<0.||t>=life) return;
  float a=-1.12+(h1(i*1.3)-.5)*.9, sp=m*mix(1.2,4.,h1(i*2.7)); vec2 v0=vec2(cos(a)*side,sin(a))*sp, vt=vec2(0,m*mix(.24,.42,h1(i*3.1))); // thrown up, then floating down
  vec2 p=vec2(side>0.?-.005*R.x:1.005*R.x,R.y*1.01)+(v0-vt)*(1.-exp(-2.*t))/2.+vt*t+m*.035*min(t,1.)*vec2(sin(t*3.3+i),0);
  float an=i*2.+t*(3.+4.*h1(i*4.4))*side; tilt=cos(t*(5.+7.*h1(i*5.5))+i);
  vec2 s=v*U*vec2(mix(5.5,10.,h1(i*9.1)),mix(3.2,6.,h1(i*6.3))); s.y*=max(.14,abs(tilt)); s=mat2(cos(an),sin(an),-sin(an),cos(an))*s;
  c=vec4(pal(h1(i*2.2)),min(K.x,1.)*smoothstep(life,life-.7,t)); gl_Position=clip(p+s);
}`,
      `in vec2 q; flat in vec4 c; flat in float tilt; out vec4 o;
void main(){ vec2 a=abs(q), w=fwidth(q); float al=smoothstep(1.,1.-w.x*1.5,a.x)*smoothstep(1.,1.-w.y*1.5,a.y)*c.a; if(al<.004) discard;
  vec3 p=mix(c.rgb,vec3(1),.1+.35*smoothstep(.82,1.,abs(tilt)))*(tilt>0.?1.:.62)*(.6+.4*abs(tilt));
  o=vec4(enc(sqrt(clamp(p,0.,.93)))*.85*al,al*.95); }`,
    ],
    wave: [
      QUAD,
      F + `uniform sampler2D tWave; uniform float row; uniform vec4 W; // base y, amp, lift
float at(float x,float k){ return texture(tWave,vec2(x,(row-k+.5)/32.)).r; }
void main(){
  float x=P.x/R.x, px=1./R.x, y=P.y; vec3 l=vec3(0); float top=0., bot=0.;
  float env=.35+.65*smoothstep(0.,.12,x)*smoothstep(1.,.88,x);
  for(int i=6;i>=0;i--){
    float k=float(i), dir=mod(k,2.)<.5?1.:-1., am=W.y*(1.-.1*k)*env;
    float sx=mod(k,3.)<1.5?x:1.-x;
    float a=at(sx,k*3.), b=at(sx+2.*px*U,k*3.);
    float sway=sin(x*(5.+k)+T*(.5+.13*k)*dir+k*1.7)*(.10+.05*k)*W.y;
    float swb=sin((x+2.*px*U)*(5.+k)+T*(.5+.13*k)*dir+k*1.7)*(.10+.05*k)*W.y;
    float yy=W.x-dir*a*am-sway-W.z*k, yb=W.x-dir*b*am-swb-W.z*k;
    float sl=(yb-yy)/(2.*U), d=abs(y-yy)/sqrt(1.+sl*sl*.8)/U;
    vec3 c=pal(x*.45+k*.12-T*.03);
    float w=k<.5?1.5:.9;
    float line=exp(-pow(d/w,1.6)), glow=1./(1.+d*d*.018);
    float str=k<.5?1.:(.5-.05*k);
    l+=c*(glow*.16+line*1.1)*str+vec3(1)*line*(k<.5?1.5:.12)*str;
    if(i==0) top=yy; if(i==4) bot=yy;
  }
  // silk between the front line and the echoes
  float lo=min(top,bot), hi=max(top,bot), in1=smoothstep(lo-2.*U,lo+4.*U,y)*smoothstep(hi+2.*U,hi-4.*U,y);
  float g=(y-lo)/max(hi-lo,1.);
  l+=pal(x*.45+.2+g*.3-T*.03)*in1*(.09+.3*g*g);
  // light falling below the front line, combed into fine rays
  float dn=(y-top)/(W.y*1.1);
  float comb=.55+.45*sin(P.x/U*.9)*sin(P.x/U*.31+T);
  if(dn>0.) l+=pal(x*.45-T*.03)*exp(-dn*3.4)*.26*comb*(.5+BASS);
  l*=smoothstep(0.,.18,V.y);
  o=vec4(l*K.x*(.75+.6*PULSE+DROP),0.);
}`,
    ],
    bars: [
      QUAD,
      F + `uniform sampler2D tBins;
void main(){
  float n=K.y, H=K.z, base=K.w; float up=base-P.y; bool refl=up<0.;
  float X=P.x;
  if(refl){ up=-up*1.9; X+=sin(P.y/U*.55+T*3.)*(1.5+up*.02)*U; }
  float cw=R.x/n, id=clamp(floor(X/cw),0.,n-1.), fx=(X/cw-id);
  float half_=n*.5, m=id<half_?id:n-1.-id;
  float bi=(m+.5)/half_;
  float v=texture(tBins,vec2(bi,.25)).r, pk=texture(tBins,vec2(bi,.75)).r;
  float r=h1(id*7.3+3.), r2=h1(id*3.1+9.);
  float bld=(.05+.11*r)*H;
  float h=bld+v*H*(.62+.2*r2), ph=bld+pk*H*(.62+.2*r2)+4.*U;
  float gap=max(1.2*U,cw*.12), xw=(fx-.5)*cw, hw=cw*.5-gap*.5;
  // set-back roof on some towers
  float roof=r2>.55?step(hw*.45,abs(xw))*min(9.*U,h*.2):0.;
  float aa=.8*U;
  float sx=smoothstep(hw+aa*.5,hw-aa*.5,abs(xw));
  float body=sx*smoothstep(h-roof+aa,h-roof-aa,up)*step(0.,up);
  vec3 c=pal(bi*.42+.02*T), c2=pal(bi*.42+.25+.02*T);
  float g=clamp(up/max(h,1.),0.,1.);
  vec3 l=mix(c2,c,g)*(.05+.5*g*g*g)*body;
  // lit windows
  float ws=max(5.*U,cw*.24); vec2 wi=vec2(floor((xw+hw)/ws),floor(up/(ws*1.25)));
  vec2 wf=vec2(fract((xw+hw)/ws),fract(up/(ws*1.25)));
  float on=step(.42-.25*v,h2(wi+id*17.+floor(T*.35+h2(wi+id)*9.)*3.));
  float win=smoothstep(.12,.24,wf.x)*smoothstep(.88,.76,wf.x)*smoothstep(.15,.28,wf.y)*smoothstep(.85,.72,wf.y);
  l+=mix(c,vec3(1.,.93,.8),.35)*win*on*body*(.18+.75*g*v+.25*PULSE*v);
  l+=c*body*smoothstep(hw-1.8*U,hw,abs(xw))*(.35+.8*g);
  float cap=sx*exp(-pow((up-h+roof)/(1.7*U),2.));
  l+=(c*1.6+.7)*cap*(.6+1.8*v);
  float peak=sx*exp(-pow((up-ph)/(1.2*U),2.))*smoothstep(.02,.1,pk);
  l+=(c2+.35)*peak*1.1;
  l+=c*exp(-max(up-h,0.)/(H*.07))*smoothstep(cw*.75,0.,abs(xw))*step(h,up)*.1*v;
  float occ=body*.62;
  if(refl){ float f=exp(-(P.y-base)/(R.y-base)*2.4)*.42; l*=f; occ*=f*.7; }
  float hz=exp(-pow((P.y-base)/(1.4*U),2.)); l+=c*hz*.8;
  o=vec4(l*K.x*(.85+.5*PULSE+DROP*.6),occ*min(K.x,1.));
}`,
    ],
    ink: [
      QUAD,
      F + `uniform vec4 I; // age 0..1, seed, colour, spin
void main(){
  vec2 q=V*2.-1.; float a=I.x, sd=I.y, g=1.-exp(-a*11.);
  float cs=cos(I.w),sn=sin(I.w); q=mat2(cs,sn,-sn,cs)*q;
  float r=length(q); if(r>1.) discard;
  float an=atan(q.y,q.x); vec2 dn=q/max(r,1e-3);
  float finger=pow(vn(dn*3.1+sd*31.),3.)*1.15+vn(dn*8.+sd*13.)*.16;
  float edge=(.24+.42*finger)*g*(1.+.06*a);
  float field=edge*edge/max(r*r,1e-4); field*=field;
  for(int i=0;i<9;i++){ float fi=float(i), b=h1(fi*3.7+sd*91.)*6.283, l=(.42+.5*h1(fi*9.1+sd*57.))*g;
    float dr=.018+.055*pow(h1(fi*5.3+sd*23.),2.); vec2 c=vec2(cos(b),sin(b))*l; vec2 e=q-c; float al=dot(e,c/max(l,1e-3)); e-=c/max(l,1e-3)*al*.35;
    float f=dr*dr/max(dot(e,e),1e-5); field+=f*f; }
  float body=smoothstep(.75,1.15,field);
  float pig=fbm(q*3.4+sd*40.+vec2(a*.5,-a*.3)+fbm(q*2.+sd*9.)*1.6);
  float rim=smoothstep(3.2,.95,field);
  float gone=smoothstep(.45,1.,a);
  float al=body*smoothstep(gone*1.15-.25,gone*1.15,pig+.12)*(1.-gone*gone);
  vec3 c=mix(pal(I.z),pal(I.z+.24),smoothstep(.25,.75,pig));
  c=pow(c,vec3(1.3))*(.45+1.5*pig*pig); c*=1.-.4*rim*smoothstep(.0,.2,a);
  float gl=pow(max(1.-abs(pig-.55)*11.,0.),2.)*.3;                    // wet shine
  float glow=smoothstep(.04,.9,field)*(1.-body)*.12*(1.-gone)*smoothstep(1.,.6,r);
  float fresh=exp(-a*14.);
  float k=K.x; al*=.84*min(k*1.3,1.);
  o=vec4((c*.95+gl)*al*(1.+1.2*fresh)+pal(I.z)*glow*k,al);
}`,
    ],
    pool: [
      `layout(location=0) in vec4 a0; layout(location=1) in vec4 a1; layout(location=2) in vec4 a2; layout(location=3) in vec4 a3;
uniform vec4 K; out vec2 q; out vec4 c; flat out float kind; flat out float len;
// a0 start, speed | a1 born, life, size, trail s | a2 gravity, drag, turbulence, seed | a3 colour, heat, brightness, kind
vec2 at(float t){ vec2 vt=vec2(0,a2.x)/a2.y; float s=a2.w*6.2832;
  vec2 p=a0.xy+(a0.zw-vt)*(1.-exp(-a2.y*t))/a2.y+vt*t;
  return p+a2.z*min(t,1.5)*vec2(sin(t*1.9+s)+.5*sin(t*4.3+s*3.),.6*sin(t*1.5+s*2.)); }
void main(){
  float age=K.x-a1.x, life=a1.y; gl_Position=vec4(2,2,2,1); q=vec2(0); c=vec4(0); kind=a3.w; len=2.;
  if(age<0.||age>=life) return;
  float k=float(gl_VertexID>>1)/8., sd=float(gl_VertexID&1)*2.-1., lf=age/life;
  float tr=min(a1.w,age), t=age-tr*k, sz=a1.z;
  vec2 hd=at(age), tl=at(age-tr), p=at(t), d=at(t+.012)-at(t-.012);
  float dl=length(d); d=dl>1e-3?d/dl:vec2(0,-1);
  float L=length(hd-tl)+2.*sz;
  p+=d*sz*(1.-2.*k); p+=vec2(-d.y,d.x)*sd*sz*(kind>.5&&kind<2.5?1.:1.-.55*k);
  q=vec2(sd,L*k/sz); len=L/sz;
  float I=a3.z*K.y;
  if(kind>2.5) I*=1.-smoothstep(.5,1.,lf)*(.55+.45*sin(age*55.+a2.w*80.)), I*=1.-lf*lf;
  else if(kind>1.5) I*=pow(1.-lf,2.);
  else I*=smoothstep(0.,.06,lf)*pow(1.-lf,.7)*(.72+.28*sin(age*(9.+a2.w*14.)+a2.w*50.));
  c.rgb=mix(pal(a3.x),vec3(1.,.95,.86),a3.y*exp(-lf*3.5))*I;
  gl_Position=clip(p);
}`,
      `in vec2 q; in vec4 c; flat in float kind; flat in float len; out vec4 o;
void main(){
  float I;
  if(kind>.5&&kind<2.5){ float r=length(vec2(q.x,q.y-1.)); if(r>1.) discard;
    I=kind<1.5?smoothstep(1.,.82,r)*(.35+.65*r*r):exp(-r*r*5.)-.0067; }
  else { float f=max(1.-q.y,0.), r=q.x*q.x+f*f, t=1.-clamp((q.y-1.)/max(len-1.,.001),0.,1.);
    I=max(exp(-r*4.5)-.011,0.)*t*t+exp(-r*20.)*t*t*t*2.6; }
  o=vec4(c.rgb*I,0.);
}`,
    ],
    shock: [
      `uniform vec4 S0[12]; uniform vec4 S1[12]; out float v; out float an; flat out vec4 s;
void main(){ vec4 a=S0[gl_InstanceID]; s=S1[gl_InstanceID];
  float k=float(gl_VertexID>>1)/128.*2.*PI; v=float(gl_VertexID&1)*2.-1.; an=k;
  vec2 d=vec2(cos(k),sin(k)); float wob=1.+.006*sin(k*3.+s.z*9.+T*2.)+.003*sin(k*8.-T*3.);
  gl_Position=clip(a.xy+d*vec2(1.,s.w)*max(a.z*wob+v*a.w,0.)); }`,
      `in float v; in float an; flat in vec4 s; out vec4 o; uniform vec4 K;
float rim(float x){ return exp(-x*x*(x>0.?420.:90.))*1.25+exp(-abs(x)*7.)*.15; }
void main(){
  float n=vn(vec2(cos(an),sin(an))*2.6+s.z*7.+T*.4), x=v-.42;
  float d=.05+.09*n;
  vec3 w=vec3(rim(x-d),rim(x),rim(x+d));                       // colours split like glass
  vec3 c=pal(s.x+n*.3), c2=pal(s.x+.35);
  float behind=v<.42?exp((v-.42)*3.4):0.;
  float ca=pow(1.-abs(2.*vn(vec2(an*7.+n*4.+v*1.5,v*2.2-T*.8+s.z*5.))-1.),6.)*behind; // rippling light inside
  float dark=exp(-pow((x+.16)*9.,2.));
  vec3 l=(w*1.05+mix(c,c2,n)*(rim(x)*1.3))*(.45+1.*n)+c*behind*behind*.34+c*exp(-pow((x+.42)*6.,2.))*.3*(.4+n)+c2*ca*1.1;
  l*=smoothstep(-1.,-.6,v)*smoothstep(1.,.75,v);
  o=vec4(l*s.y*K.x,dark*.16*min(s.y,1.)*smoothstep(-1.,-.6,v));
}`,
    ],
    bolt: [
      `layout(location=0) in vec4 a0; layout(location=1) in vec4 a1; uniform vec4 K; uniform vec4 I; // I: age, colour, seed
out float u; out float b; out float pr;
void main(){ float st=floor(I.x*22.);
  vec2 j=(vec2(h2(floor(a0.xy/U*.09)+st),h2(floor(a0.yx/U*.09)+st+7.))-.5)*U*(3.+20.*I.x);
  u=a1.x; b=a1.z; pr=a1.y; gl_Position=clip(a0.xy+j*step(.01,a1.y)+a0.zw*a1.x*a1.w*20.*U); }`,
      `in float u; in float b; in float pr; out vec4 o; uniform vec4 K; uniform vec4 I;
void main(){
  float a=I.x, show=smoothstep(pr-.02,pr,a*9.);
  float fl=exp(-a*6.5)+.75*exp(-pow((a-.17)*17.,2.))+.3*exp(-pow((a-.33)*14.,2.));
  float core=exp(-u*u*170.)*7.+exp(-u*u*36.)*1.4, halo=max(exp(-abs(u)*4.2)-.015,0.)*.5;
  vec3 c=pal(I.y);
  o=vec4((mix(c,vec3(1),.72)*core+c*halo)*b*fl*show*K.x,0.);
}`,
    ],
    warp: [
      `uniform vec4 K; uniform vec4 I; out vec2 q; out vec3 c; out float cap; // I: clock, tail, bright
void main(){
  float i=float(gl_InstanceID), a=h1(i*1.7+.3)*2.*PI, r=.1+.9*sqrt(h1(i*3.1+7.)), sp=.6+.8*h1(i*7.7+1.);
  float f=fract(I.x*sp+h1(i*5.3+2.)), z=1.02-f, z2=min(z+I.y*(.4+.6*h1(i*9.1)),1.25);
  vec2 d=vec2(cos(a),sin(a)), hr=R*.5, cn=R*vec2(.5,.46);
  float S=length(hr)*.36;
  vec2 A=cn+d*r*S/max(z,.05), B=cn+d*r*S/z2;
  float k=float(gl_VertexID>>1), sd=float(gl_VertexID&1)*2.-1.;
  vec2 dr=normalize(A-B+1e-4), p=mix(A,B,k), wd=vec2(-dr.y,dr.x);
  float w=U*(1.+2.6*f*f)*(k>.5?.35:1.);
  float w0=U*(1.+2.6*f*f)*2.; cap=w0/(length(A-B)+2.*w0);
  p+=wd*sd*w*2.+dr*w*2.*(1.-2.*k);
  vec2 e=(A-cn)/hr; float clear=smoothstep(.22,.95,length(e));
  q=vec2(sd,k); c=mix(pal(h1(i*2.3)*.9),vec3(1),.35)*K.x*I.z*clear*smoothstep(0.,.25,f)*(.35+1.5*f*f);
  if(A.x<-300.&&B.x<-300.) c*=0.;
  gl_Position=clip(p);
}`,
      `in vec2 q; in vec3 c; in float cap; out vec4 o; void main(){ float t=1.-q.y, f=max(1.-q.y/cap,0.), r=q.x*q.x+f*f; o=vec4(c*max(exp(-r*4.)-.018,0.)*(t*t*1.1+exp(-pow(max(q.y-cap,0.)*16.,2.))*1.3),0.); }`,
    ],
    rain: [
      `uniform vec4 K; uniform vec4 I; out vec2 q; out vec3 c; flat out float m; // I: clock, mode, wind
void main(){
  float i=float(gl_InstanceID); int vid=gl_VertexID; float mode=I.y, drop=0.;
  if(mode>1.5){ drop=floor(i/5.); float t=i-drop*5.; i=drop; drop=t; }
  float dp=h1(i*2.9+1.), sp=mix(.55,1.15,dp)*(.9+.2*h1(i*4.4)), ph=I.x*sp+h1(i*6.1+5.)*7., cy=floor(ph), f=ph-cy;
  float x=h2(vec2(i*1.3,mod(cy,997.)))*1.16-.08, gy=R.y*(mix(.87,.992,dp)+.008*h2(vec2(cy,i)));
  float land=.68; vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1., p; m=mode; q=v; c=vec3(0); gl_Position=vec4(2,2,2,1);
  float px=x*R.x; vec3 col=mix(pal(x*.7+.1*h1(i)),vec3(1),.18);
  if(mode<.5){
    if(f>land) return;
    float len=U*mix(46.,150.,dp)*(1.+.5*BASS), y=mix(-len,gy,f/land);
    vec2 d=normalize(vec2(I.z,1.)); vec2 hd=vec2(px-(gy-y)*I.z,y);
    float w=U*mix(1.1,2.5,dp);
    p=hd-d*len*(.5-.5*v.y)+vec2(d.y,-d.x)*v.x*w;
    float side=abs(hd.x/R.x*2.-1.), low=hd.y/R.y;
    c=col*mix(.3,1.15,dp)*mix(.35,1.,max(smoothstep(.2,.9,side),smoothstep(.6,1.,low)));
  } else {
    if(f<land) return; float a=(f-land)/(1.-land);
    if(mode<1.5){ float s=U*mix(16.,64.,dp)*(1.-exp(-a*3.2)); p=vec2(px,gy)+v*vec2(s,s*.3); q=v; c=col*(1.-a)*(1.-a)*mix(.5,1.3,dp); m=1.+a*.5; }
    else { float g=h2(vec2(i+drop*31.,mod(cy,991.))), tt=a*(1.-land)/max(sp*.45,.1)*1.6;
      vec2 vel=U*vec2((g-.5)*170.,-(110.+130.*h1(g*91.)))*mix(.5,1.1,dp);
      vec2 b=vec2(px,gy)+vel*tt+vec2(0,U*460.*tt*tt); if(b.y>gy+2.) return;
      p=b+v*U*mix(1.6,3.2,dp); c=col*1.5*(1.-a); m=2.; }
  }
  c*=K.x; gl_Position=clip(p);
}`,
      `in vec2 q; in vec3 c; flat in float m; out vec4 o;
void main(){ float I;
  if(m<.5){ float t=q.y*.5+.5; I=exp(-q.x*q.x*4.)*(t*t*t*.9+exp(-pow((1.-t)*9.,2.))*1.3)*smoothstep(1.,.98,t); }
  else if(m<1.9){ float r=length(q); if(r>1.) discard; I=exp(-pow((r-.86)*11.,2.))+.45*exp(-pow((r-.5)*9.,2.))*step(1.1,m)+.1*(1.-r); }
  else { float r=dot(q,q); I=max(exp(-r*4.)-.018,0.)*1.6; }
  o=vec4(c*I,0.); }`,
    ],
    petals: [
      `uniform vec4 K; uniform vec4 I; out vec2 q; out vec4 s; flat out vec3 a,b; // I: clock, wind, amount
void main(){
  float i=float(gl_InstanceID), dp=h1(i*3.7+1.), near=step(.93,h1(i*8.3)); vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  float sp=mix(.045,.1,dp)*(1.+near*.7), ph=I.x*sp+h1(i*5.9)*9., cy=floor(ph), f=ph-cy, t=I.x*(.7+.5*h1(i*1.9))+i;
  float hx=h2(vec2(i,mod(cy,991.))); 
  hx=hx<.5?hx*hx*2.:1.-2.*(1.-hx)*(1.-hx); hx=mix(hx,h1(i+cy),.25);
  float x=hx*1.2-.1+.045*sin(t*.9)+.025*sin(t*2.1+i)+I.y*(f-.3);
  float y=f*1.16-.08+.012*sin(t*1.8);
  float sz=U*mix(12.,27.,dp)*(1.+near*1.7);
  float r=t*.8+i*2., fl=t*1.7+i, ct=cos(fl), st=sin(fl);
  vec2 p=v*sz; p.y*=1.15; p.x*=.28+.72*abs(ct); p.y*=.8+.2*st; p=mat2(cos(r),sin(r),-sin(r),cos(r))*p;
  q=v*1.08; s=vec4(ct,near,dp,min(K.x,1.)*mix(.75,1.,dp)*(1.-near*.35)*smoothstep(0.,.05,f));
  a=pal(h1(i*2.2)*.5); b=pal(h1(i*2.2)*.5+.2);
  gl_Position=clip(vec2(x,y)*R+p);
}`,
      `in vec2 q; in vec4 s; flat in vec3 a,b; out vec4 o;
void main(){
  float t=q.y*.5+.5, n=.09*smoothstep(.2,0.,abs(q.x));
  float w=.8*pow(max(t,0.),.42)*sqrt(max(1.-pow(max(t-.3,0.)/.7,2.2),0.));
  float soft=mix(.09,.34,s.y), d=min(w-abs(q.x),(1.-n)-t);
  float al=smoothstep(0.,soft,d)*s.w; if(al<.004) discard;
  float vein=.06*sin(q.x*26./(t+.25))*(1.-t);
  vec3 c=mix(mix(a,b,.25)*.9,mix(b,vec3(1),.38),smoothstep(.05,1.,t))+vein;
  c*=.62+.5*abs(s.x)+.25*smoothstep(-.6,.8,q.x*sign(s.x));
  float spec=pow(max(1.-abs(s.x-.35),0.),14.)*.5;
  o=vec4((enc(sqrt(clamp(c,0.,.93)))*.8+spec*.6)*al,al*.94);
}`,
    ],
    covers: [
      `layout(location=0) in vec4 a0; layout(location=1) in vec4 a1; uniform vec4 K; uniform vec4 I; // I: centre, size, age
out vec2 uv; out vec3 br; out vec3 nn; out vec2 fd; out float lift; flat out float sd;
mat3 rot(vec3 a,float t){ float c=cos(t),s=sin(t); vec3 k=a*(1.-c); return mat3(k.x*a.x+c,k.x*a.y+a.z*s,k.x*a.z-a.y*s,k.y*a.x-a.z*s,k.y*a.y+c,k.y*a.z+a.x*s,k.z*a.x+a.y*s,k.z*a.y-a.x*s,k.z*a.z+c); }
void main(){
  float age=I.w; uv=a0.xy; sd=a1.x; int m=gl_VertexID%3; br=vec3(m==0,m==1,m==2);
  vec3 c=vec3(a0.zw-.5,0.), p=vec3(a0.xy-.5,0.)-c;
  vec2 im=vec2(.08,-.06); float dist=length(c.xy-im), tt=max(age-K.z-dist*.16,0.);
  vec3 ax=normalize(vec3(h1(sd*91.)-.5,h1(sd*37.)-.5,(h1(sd*53.)-.5)*.6)+1e-3);
  mat3 M=rot(ax,(3.5+7.*h1(sd*17.))*(1.-exp(-tt*1.1)));
  p=M*p; nn=M*vec3(0,0,1);
  vec2 dir=normalize(c.xy-im+vec2(h1(sd*71.)-.5,h1(sd*29.)-.5)*.35);
  float sp=1.6+2.6*h1(sd*43.)-dist*.8, e=(1.-exp(-tt*2.1))/2.1;
  c.xy+=dir*sp*e; c.y+=1.15*tt*tt-.55*e; c.z+=(-.4+2.6*pow(h1(sd*61.),2.))*e;
  // arrives with a swing, swells just before it breaks
  float q=clamp(age/K.z,0.,1.), in_=1.-pow(1.-min(q*1.5,1.),3.), sw=(1.-in_)*1.5;
  mat3 Y=rot(vec3(0,1,0),sw); p=Y*(p+c); if(tt<=0.) nn=Y*nn;
  p*=(.55+.45*in_)*(1.+.05*smoothstep(.75,1.,q)*step(tt,0.));
  float z=1.9/max(1.9-p.z,.25);
  lift=p.z; fd=vec2(smoothstep(1.25,2.1,tt+.25*h1(sd*11.)),smoothstep(0.,.06,tt));
  fd.x=1.-(1.-fd.x)*smoothstep(0.,.3,q);
  gl_Position=clip(I.xy+p.xy*z*I.z);
}`,
      `in vec2 uv; in vec3 br; in vec3 nn; in vec2 fd; in float lift; flat in float sd; out vec4 o; uniform sampler2D tArt; uniform vec4 K; uniform vec4 I;
void main(){
  vec3 n=normalize(nn); bool back=n.z<0.; if(back) n=-n;
  vec3 w=fwidth(br)+1e-5, e3=br/w; float e=min(e3.x,min(e3.y,e3.z));
  float al=mix(1.,smoothstep(0.,1.2,e),fd.y)*(1.-fd.x);
  vec3 c=texture(tArt,uv).rgb; if(back) c=mix(c,vec3(dot(c,vec3(.33))),.4)*.45;
  float df=.45+.65*max(dot(n,normalize(vec3(-.35,-.5,.8))),0.);
  float t=T*.6; vec3 h=normalize(vec3(sin(t+sd*2.)*.5,-.35,1.));
  float sp=pow(max(dot(n,h),0.),42.)*fd.y, fr=pow(1.-n.z,2.5);
  float edge=exp(-e*.55)*fd.y;
  float gl=smoothstep(.12,0.,abs(uv.x+uv.y*.4-(I.w/K.z)*1.9+.2))*(1.-fd.y)*.8;
  vec3 l=enc(c)*mix(1.,df,fd.y)+pal(uv.x*.5+n.x*.6)*(edge*1.3+fr*.55*fd.y)+vec3(1.)*(sp*1.7+edge*.35+gl);
  o=vec4(l*al,al*.97)*min(K.x,1.);
}`,
    ],
    card: [
      `uniform vec4 Q; uniform vec4 I; out vec2 P; // Q: centre, half size  I: age, end, margin, cover
void main(){ vec2 v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; P=v*(Q.zw+I.z);
  float in_=1.-exp(-I.x*4.2), a=(1.-in_)*.9+sin(I.x*.9)*.035, b=(1.-in_)*-.25+cos(I.x*.7)*.03, F=Q.z*4.;
  vec3 p=vec3(P*(.86+.14*in_),0.); p=vec3(p.x*cos(a),p.y,-p.x*sin(a)); p=vec3(p.x,p.y*cos(b)-p.z*sin(b),p.z*cos(b)+p.y*sin(b));
  float w=1.-p.z/F; gl_Position=clip(Q.xy+p.xy/w+vec2(0,(1.-in_)*30.*U))*w; gl_Position.w=w; }`,
      `in vec2 P; out vec4 o; uniform vec4 Q; uniform vec4 I; uniform vec4 K; uniform sampler2D tArt,tText,tBins;
float box(vec2 p,vec2 b,float r){ vec2 q=abs(p)-b+r; return min(max(q.x,q.y),0.)+length(max(q,0.))-r; }
void main(){
  float a=I.x, aa=.75; vec2 hs=Q.zw; float r=26.*U;
  float open=1.-pow(1.-clamp(a/.6,0.,1.),4.), out_=smoothstep(I.y-.75,I.y,a);
  float d=box(P,vec2(mix(hs.y,hs.x,open),hs.y),r);
  float in_=smoothstep(0.,.25,a);
  float pan=smoothstep(aa,-aa,d);
  vec2 n=P/hs; vec3 c1=pal(.02), c2=pal(.36);
  vec3 l=vec3(0); float occ=pan*.84;
  l+=mix(c1,c2,n.x*.5+.5)*pan*(.008+.03*smoothstep(1.,-1.,n.y)+.012*PULSE);
  float ang=atan(n.y,n.x)/6.2832, tr=fract(ang-a*.42), t2=fract(tr+.5), run=pow(tr,5.)*smoothstep(1.,.93,tr)+pow(t2,5.)*smoothstep(1.,.93,t2);
  float bd=exp(-pow(d/(1.5*U),2.)), gl=exp(-max(d,0.)/(15.*U))*step(0.,d)+exp(min(d,0.)/(9.*U))*step(d,0.)*.35;
  vec3 bc=mix(c1,c2,.5+.5*sin(ang*12.566+a));
  l+=(bc*.7+.12+(bc+.6)*run*2.2)*bd*(.7+.6*PULSE)+bc*gl*(.10+.42*run+.14*PULSE)*smoothstep(I.z,I.z*.4,d);
  occ=max(occ,gl*.35*step(0.,d)*smoothstep(I.z,I.z*.4,d));
  // cover
  float cs=I.w; vec2 cc=P-vec2(-hs.x+hs.y,0.); float ci=1.-pow(1.-clamp((a-.12)/.55,0.,1.),3.);
  float cd=box(cc,vec2(cs*ci),16.*U), cm=smoothstep(aa,-aa,cd)*step(.01,ci);
  vec2 cu=cc/(cs*max(ci,.01))*.5+.5; vec3 art=enc(texture(tArt,cu*mix(.8,.96,ci)+mix(.1,.02,ci)).rgb);
  float sh=smoothstep(.16,0.,abs(cu.x+cu.y*.35-(a-.5)*1.5))*.8;
  art+=vec3(sh); l=mix(l,art,cm); occ=max(occ,cm); l+=(bc*.6+.2)*exp(-pow(cd/(1.1*U),2.))*ci*.8;
  // words, uncovered by a passing light
  vec2 to=vec2(-hs.x+hs.y*2.,-hs.y), ts=vec2(hs.x*2.-hs.y*2.,hs.y*2.), tu=(P-to)/ts;
  if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.){
    float fr=(a-.38)*1.75-tu.y*.28, rv=smoothstep(fr,fr-.16,tu.x), hot=exp(-pow((tu.x-fr+.07)*13.,2.));
    float slide=(1.-rv)*.03; vec4 tx=texture(tText,tu+vec2(slide,0.));
    float ta=tx.a*rv; vec3 tc=mix(vec3(2.4),(c1+.25)*2.,smoothstep(.62,.66,tu.y)*.55+smoothstep(.27,.24,tu.y)*.8);
    l=mix(l,tc,ta*.96); occ=max(occ,ta); l+=(c1+.7)*hot*(tx.a*3.+.05)*pan;
    float bx=tu.x*48./.94, id=floor(bx); if(id<48.){ float bv=texelFetch(tBins,ivec2(int(id),0),0).r*smoothstep(.6,1.4,a);
      float by=(hs.y-20.*U-P.y)/(24.*U), bw=smoothstep(.12,.25,fract(bx))*smoothstep(.88,.75,fract(bx));
      l+=mix(c1,c2,tu.x)*bw*step(0.,by)*smoothstep(bv+.06,bv,by)*.75; }
  }
  // leaves as drifting light
  float nz=fbm(P/(46.*U)+vec2(0,a*.6)); float cut=out_*1.25; float keep=smoothstep(cut-.16,cut,nz+.12+ (1.-out_)*.2);
  l=l*keep+(bc+.3)*exp(-pow((nz+.12-cut+.02)*16.,2.))*smoothstep(0.,.1,out_)*(1.-out_)*pan*2.2; occ*=keep;
  o=vec4(l,occ)*in_*min(K.x,1.);
}`,
    ],
    // ---- finishing
    down: [FULL, `in vec2 V; out vec4 o; uniform sampler2D t; uniform vec4 K; void main(){ vec2 h=K.xy;
  o=min((texture(t,V+h*vec2(-1,-1))+texture(t,V+h*vec2(1,-1))+texture(t,V+h*vec2(-1,1))+texture(t,V+h*vec2(1,1)))*.25,vec4(24.)); o.rgb*=1.-K.z*min(o.a,1.); }`],
    up: [FULL, `in vec2 V; out vec4 o; uniform sampler2D t; uniform vec4 K; void main(){ vec2 h=K.xy; vec4 s=texture(t,V)*4.;
  s+=(texture(t,V+vec2(h.x,0))+texture(t,V-vec2(h.x,0))+texture(t,V+vec2(0,h.y))+texture(t,V-vec2(0,h.y)))*2.;
  s+=texture(t,V+h)+texture(t,V-h)+texture(t,V+vec2(h.x,-h.y))+texture(t,V+vec2(-h.x,h.y)); o=s/16.*K.z; }`],
    comp: [FULL, `in vec2 V; out vec4 o; uniform sampler2D tS,tB,tF; uniform vec4 K;
void main(){
  vec4 s=texture(tS,V), f=texture(tF,V); vec3 b=texture(tB,V).rgb;
  vec3 l=s.rgb+b*K.x+f.rgb*(1.-s.a*.85); float occ=1.-(1.-clamp(s.a,0.,1.))*(1.-clamp(f.a,0.,1.));
  l*=K.y; l=l*l/(l+.012);
  l=sqrt(1.-exp(-l));
  float m=max(l.r,max(l.g,l.b));
  float n=h2(gl_FragCoord.xy+fract(T)*61.)-.5;
  l=max(l+n/255.*step(.002,m),0.);
  o=vec4(l,clamp(max(occ,m*(1.+K.z*(1.-m))),0.,1.));
}`],
  };

  // ---------------------------------------------------------------- helpers
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[(Math.random() * a.length) | 0];
  function hexToLight(hex) {
    const n = parseInt(String(hex).slice(1), 16) || 0;
    let c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2));
    let m = Math.max(c[0], c[1], c[2], 1e-3);
    if (m < 0.02) c = [0.5, 0.5, 0.55]; // black gives no light, so use a cool grey
    m = Math.max(c[0], c[1], c[2]);
    const k = Math.max(0.85 / m, 1);
    c = c.map((v) => v * k);
    const g = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    return c.map((v) => clamp(g + (v - g) * 1.12, 0, 1));
  }

  // ---------------------------------------------------------------- engine
  function create(canvas, opts) {
    opts = opts || {};
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) return null;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const gap = 1000 / (opts.maxFps || 60);

    let W = 0, H = 0, U = 1;
    let lost = false, dead = false;
    let ext, par, hdr, progs, ubo, scene, soft, levels, binTex, waveTex, artTex, textTex, coverBuf, coverVao, coverCount;
    let pools, bolts;

    let T = 1; // the effects' own clock, in seconds: the speed slider changes how fast it runs
    let N = 1; // real time, for everything that answers the music
    let lastMs = 0, dueMs = 0;
    const gain = {}, want = {}, demo = {};
    for (const id of IDS) (gain[id] = 0), (want[id] = 0), (demo[id] = 0);
    let strength = 0.6, strengthTo = 0.6;
    let speed = 1, react = 1, reach = 1, reachTo = 1; // fine-tuning
    const amt = {}, sides = [1, 1, 1, 1], sidesTo = [1, 1, 1, 1]; // sides: left, top, right, bottom
    for (const id of IDS) amt[id] = 1;
    // How bright an effect is for its amount; the rest of the amount goes into more or bigger pieces.
    const shine = (id) => (amt[id] <= 1 ? amt[id] : 1 + (amt[id] - 1) * 0.4);
    const col = new Float32Array(24), colTo = new Float32Array(24);
    const g = new Float32Array(16 + 24);
    const A = { level: 0, bass: 0, mid: 0, treble: 0, pulse: 0 };
    let drop = 0, dropRaw = 0, flow = 0, warpClock = 0, warpFast = 0, rainClock = 0, petalClock = 0, wind = 0;
    let cometClock = Math.random(), airClock = Math.random() * 50, smokeClock = 0;
    let beatDue = false, dropDue = false, lastBeat = -9, lastDrop = -99;
    const binNow = new Float32Array(BINS * 2), peakHold = new Float32Array(BINS);
    const waveRow = new Float32Array(WAVE);
    let waveHead = 0, waveClock = 0;
    let bgA = null; // the frame being drawn from

    // ---- gpu objects
    function shader(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    }
    // Programs are built when an effect is first needed and used once ready, so nothing stutters.
    function program(name) {
      let p = progs[name];
      if (!p) {
        const [v, f] = SH[name];
        const id = gl.createProgram();
        const vs = shader(gl.VERTEX_SHADER, HEAD + v), fs = shader(gl.FRAGMENT_SHADER, HEAD + f);
        gl.attachShader(id, vs);
        gl.attachShader(id, fs);
        gl.linkProgram(id);
        p = progs[name] = { id, vs, fs, ready: false, bad: false, u: null };
      }
      if (p.ready) return p;
      if (p.bad || lost) return null;
      if (par && !opts.wait && !gl.getProgramParameter(p.id, par.COMPLETION_STATUS_KHR)) return null;
      if (!gl.getProgramParameter(p.id, gl.LINK_STATUS)) {
        if (!gl.isContextLost()) {
          p.bad = true;
          console.error("fx: " + name + ": " + (gl.getShaderInfoLog(p.vs) || gl.getShaderInfoLog(p.fs) || gl.getProgramInfoLog(p.id)));
        }
        return null;
      }
      gl.deleteShader(p.vs);
      gl.deleteShader(p.fs);
      p.u = {};
      const n = gl.getProgramParameter(p.id, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const nm = gl.getActiveUniform(p.id, i).name.replace("[0]", "");
        p.u[nm] = gl.getUniformLocation(p.id, nm);
      }
      const b = gl.getUniformBlockIndex(p.id, "G");
      if (b !== gl.INVALID_INDEX) gl.uniformBlockBinding(p.id, b, 0);
      gl.useProgram(p.id);
      const units = { t: 0, tBins: 1, tWave: 2, tArt: 3, tText: 4, tS: 0, tB: 5, tF: 6 };
      for (const k in units) if (p.u[k]) gl.uniform1i(p.u[k], units[k]);
      p.ready = true;
      return p;
    }
    function use(name) {
      const p = program(name);
      if (p) gl.useProgram(p.id);
      return p;
    }
    function texture(unit, filter) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    function target(w, h) {
      w = Math.max(1, Math.round(w));
      h = Math.max(1, Math.round(h));
      const tex = texture(0, gl.LINEAR);
      if (hdr) gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
      else gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb, w, h };
    }
    function freeTargets() {
      for (const t of [scene, soft].concat(levels || [])) if (t) (gl.deleteTexture(t.tex), gl.deleteFramebuffer(t.fb));
      scene = soft = levels = null;
    }
    function makeTargets() {
      freeTargets();
      if (!W || !H) return;
      scene = target(W, H);
      const k = Math.min(1, Math.max(0.5, 480 / Math.min(W, H))); // smooth light doesn't need every pixel
      soft = target(W * k, H * k);
      levels = [4, 8, 16, 32, 64].map((d) => target(W / d, H / d));
    }

    // Moving points of light. Each is written once when it's born; the graphics card moves it and draws its trail.
    function pool(cap) {
      const data = new Float32Array(cap * 16), buf = gl.createBuffer(), vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      data.fill(-1e6);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 64, i * 16);
        gl.vertexAttribDivisor(i, 1);
      }
      gl.bindVertexArray(null);
      return { cap, data, buf, vao, head: 0, fresh: 0, until: 0 };
    }
    function born(p, x, y, vx, vy, delay, life, size, trail, grav, drag, turb, colour, heat, bright, kind) {
      const o = p.head * 16, d = p.data;
      d[o] = x; d[o + 1] = y; d[o + 2] = vx; d[o + 3] = vy;
      d[o + 4] = T + delay; d[o + 5] = life; d[o + 6] = size; d[o + 7] = trail;
      d[o + 8] = grav; d[o + 9] = drag; d[o + 10] = turb; d[o + 11] = Math.random();
      d[o + 12] = colour; d[o + 13] = heat; d[o + 14] = bright; d[o + 15] = kind;
      p.head = (p.head + 1) % p.cap;
      p.fresh = Math.min(p.fresh + 1, p.cap);
      p.until = Math.max(p.until, T + delay + life);
    }
    function drawPool(p, k) {
      if (T > p.until && !p.fresh) return;
      const pr = use("pool");
      if (!pr) return;
      if (p.fresh) {
        gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
        const start = p.head - p.fresh;
        if (start >= 0) gl.bufferSubData(gl.ARRAY_BUFFER, start * 64, p.data, start * 16, p.fresh * 16);
        else {
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.data, 0, p.head * 16);
          gl.bufferSubData(gl.ARRAY_BUFFER, (start + p.cap) * 64, p.data, (start + p.cap) * 16, -start * 16);
        }
        p.fresh = 0;
      }
      gl.bindVertexArray(p.vao);
      gl.uniform4f(pr.u.K, T, k, 0, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 18, p.cap);
      gl.bindVertexArray(null);
    }

    function init() {
      progs = {};
      ext = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
      hdr = !!ext;
      par = gl.getExtension("KHR_parallel_shader_compile");
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      ubo = gl.createBuffer();
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
      gl.bufferData(gl.UNIFORM_BUFFER, g.byteLength, gl.DYNAMIC_DRAW);
      binTex = texture(1, gl.LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, BINS, 2);
      waveTex = texture(2, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, WAVE, ROWS);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WAVE, ROWS, gl.RED, gl.FLOAT, new Float32Array(WAVE * ROWS));
      artTex = texture(3, gl.LINEAR);
      textTex = texture(4, gl.LINEAR);
      for (const u of [3, 4]) {
        gl.activeTexture(gl.TEXTURE0 + u);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      }
      gl.activeTexture(gl.TEXTURE0);
      pools = { embers: pool(1400), works: pool(2600), extra: pool(500), drops: pool(900) };
      bolts = Array.from({ length: 4 }, () => {
        const buf = gl.createBuffer(), vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, boltData.byteLength, gl.DYNAMIC_DRAW);
        for (let i = 0; i < 2; i++) gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
        gl.bindVertexArray(null);
        return { buf, vao, n: 0, born: -9, colour: 0, bright: 1 };
      });
      makeCoverMesh();
      program("comp");
      program("down");
      program("up");
      if (W) makeTargets();
      if (song) uploadSong();
    }

    // The cover as broken glass: a crooked grid cut into triangles.
    function makeCoverMesh() {
      const N = 7, pts = [];
      for (let y = 0; y <= N; y++)
        for (let x = 0; x <= N; x++) {
          const jx = x > 0 && x < N ? rnd(-0.4, 0.4) : 0, jy = y > 0 && y < N ? rnd(-0.4, 0.4) : 0;
          pts.push([(x + jx) / N, (y + jy) / N]);
        }
      const out = [];
      const tri = (a, b, c) => {
        const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3, s = Math.random();
        for (const p of [a, b, c]) out.push(p[0], p[1], cx, cy, s, 0, 0, 0);
      };
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const i = y * (N + 1) + x, a = pts[i], b = pts[i + 1], c = pts[i + N + 1], d = pts[i + N + 2];
          if (Math.random() < 0.5) tri(a, b, c), tri(b, d, c);
          else tri(a, b, d), tri(a, d, c);
        }
      coverCount = out.length / 8;
      coverBuf = gl.createBuffer();
      coverVao = gl.createVertexArray();
      gl.bindVertexArray(coverVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, coverBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
      for (let i = 0; i < 2; i++) gl.enableVertexAttribArray(i), gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
      gl.bindVertexArray(null);
    }

    // ---- lightning
    const MAXV = 6 * 640;
    const boltData = new Float32Array(MAXV * 8);
    let boltN = 0;
    function path(x0, y0, x1, y1, rough, width, bright, from, to, depth) {
      let pts = [[x0, y0], [x1, y1]];
      const len = Math.hypot(x1 - x0, y1 - y0);
      let off = len * rough;
      for (let k = 0; k < (depth ? 5 : 6) && len / pts.length > 7 * U; k++) {
        const next = [pts[0]];
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, o = rnd(-off, off);
          next.push([(a[0] + b[0]) / 2 - (dy / l) * o, (a[1] + b[1]) / 2 + (dx / l) * o], b);
        }
        pts = next;
        off *= 0.52;
      }
      const n = pts.length, nx = [], ny = [];
      for (let i = 0; i < n; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        nx.push(-dy / l);
        ny.push(dx / l);
      }
      const put = (i, s) => {
        if (boltN >= MAXV) return;
        const f = i / (n - 1), o = boltN++ * 8, taper = depth ? 1 - f * 0.75 : 1 - f * 0.35;
        boltData[o] = pts[i][0]; boltData[o + 1] = pts[i][1]; boltData[o + 2] = nx[i]; boltData[o + 3] = ny[i];
        boltData[o + 4] = s; boltData[o + 5] = from + (to - from) * f; boltData[o + 6] = bright * (depth ? 1 - f * 0.9 : 1 - f * 0.3); boltData[o + 7] = width * taper;
      };
      for (let i = 0; i < n - 1; i++) put(i, -1), put(i, 1), put(i + 1, -1), put(i + 1, -1), put(i, 1), put(i + 1, 1);
      if (depth >= 2) return pts[n - 1];
      const kids = depth ? 1 + (Math.random() * 2) | 0 : 4 + ((Math.random() * 4) | 0);
      for (let k = 0; k < kids; k++) {
        const i = 1 + ((Math.random() * (n - 3)) | 0), f = i / (n - 1), a = pts[i], b = pts[Math.min(n - 1, i + 2)];
        const an = Math.atan2(y1 - y0, x1 - x0) * 0.6 + Math.atan2(b[1] - a[1], b[0] - a[0]) * 0.4 + rnd(0.35, 0.95) * (Math.random() < 0.5 ? -1 : 1);
        const l = len * rnd(0.12, 0.34) * (1.1 - f * 0.5), at = from + (to - from) * f;
        path(a[0], a[1], a[0] + Math.cos(an) * l, a[1] + Math.sin(an) * l, rough * 1.1, width * 0.55, bright * 0.5, at, at + 0.35, depth + 1);
      }
      return pts[n - 1];
    }
    function strike(power) {
      const b = bolts.reduce((a, x) => (x.born < a.born ? x : a));
      boltN = 0;
      const right = Math.random() < 0.5, X = (f) => (right ? W * (1 - f) : W * f);
      let e;
      if (H > W || Math.random() < 0.6) e = path(X(rnd(0.02, 0.22)), -8, X(rnd(0.01, 0.12)), H * rnd(0.45, 0.8), 0.11, 1, 1, 0, 1, 0);
      else e = path(X(-0.01), H * rnd(0.05, 0.2), X(rnd(0.45, 0.7)), H * rnd(0.03, 0.14), 0.09, 1, 1, 0, 1, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, boltData, 0, boltN * 8);
      b.n = boltN;
      b.born = N;
      b.colour = Math.random();
      b.bright = power;
      for (let i = 0; i < 18; i++) {
        const a = rnd(0, 6.28), v = rnd(60, 420) * U;
        born(pools.extra, e[0], e[1], Math.cos(a) * v, Math.sin(a) * v - 80 * U, 0.1, rnd(0.3, 0.9), rnd(1.6, 3) * U, 0.05, 700 * U, 1.6, 0, b.colour, 1, 2.2, 0);
      }
      born(pools.extra, e[0], e[1], 0, 0, 0.09, 0.45, 80 * U, 0, 0, 1, 0, b.colour, 0.3, 0.4 * power, 2);
    }

    // ---- rings, ink, fireworks
    const MAXR = 12;
    const rings = []; // { x, y, born, life, reach, width, colour, bright, seed, flat }
    const s0 = new Float32Array(MAXR * 4), s1 = new Float32Array(MAXR * 4);
    function ring(x, y, reach, life, width, bright, flat, delay) {
      if (rings.length >= MAXR) rings.shift();
      rings.push({ x, y, born: T + (delay || 0), life, reach, width, colour: Math.random(), bright, seed: Math.random(), flat: flat || 1 });
    }
    const inks = [];
    let inkSide = 0;
    function splash(power) {
      if (inks.length >= 7) inks.shift();
      const m = Math.min(W, H), s = m * rnd(0.17, 0.3) * (0.75 + 0.4 * power) * (0.6 + 0.4 * amt.ink);
      inkSide = (inkSide + 1 + ((Math.random() * 2) | 0)) % 4;
      const f = rnd(0.02, 0.1), top = rnd(0.08, 0.42), low = rnd(0.58, 0.94);
      const x = inkSide % 2 ? 1 - f : f, y = inkSide < 2 ? top : low;
      inks.push({ x: x * W, y: y * H, s, born: T, life: rnd(2.6, 3.8), seed: Math.random(), colour: Math.random(), spin: rnd(0, 6.28) });
    }
    // Bright drops flying off a point near the edge, with two thin rings behind them.
    function spatter(power) {
      const m = Math.min(W, H), left = Math.random() < 0.5, p = pools.drops, c = Math.random(), many = 0.4 + 0.6 * amt.droplets;
      const x = (left ? rnd(0.03, 0.19) : rnd(0.81, 0.97)) * W, y = rnd(0.12, 0.86) * H;
      for (let i = 0, n = (26 + 44 * power) * many; i < n; i++) {
        const a = rnd(0, 6.283), far = Math.random() < 0.3, v = (far ? rnd(560, 1100) : rnd(90, 640)) * U * (0.55 + 0.6 * power);
        born(p, x, y, Math.cos(a) * v, Math.sin(a) * v, 0, rnd(0.6, 1.4), (far ? rnd(1.6, 3) : rnd(2, 5.6)) * U, 0.05, 820 * U, 1.7, 0, c + rnd(0, 0.45), 0.25, rnd(1, 2), 0);
      }
      born(p, x, y, 0, 0, 0, 0.4, m * 0.1, 0, 0, 1, 0, c, 0.4, 0.7 * power, 2);
      ring(x, y, m * (0.13 + 0.16 * power), 0.85, 26 * U, 0.55 * power);
      ring(x, y, m * (0.08 + 0.1 * power), 0.85, 18 * U, 0.4 * power, 1, 0.09);
    }
    // A line of light that runs inwards from the edges of the screen.
    const lines = [], s2 = new Float32Array(24);
    function runIn(power) {
      if (lines.length >= 6) lines.shift();
      lines.push({ born: T, life: 1.15, reach: (110 + 190 * power) * U, colour: Math.random(), bright: Math.min(1, 0.35 + 0.75 * power) });
    }
    const rockets = [];
    function launch(delay) {
      if (rockets.length > 7) return;
      const m = Math.min(W, H), side = Math.random() < 0.5 ? rnd(0.07, 0.3) : rnd(0.7, 0.93);
      const x = side * W, y = H * rnd(0.09, W > H ? 0.36 : 0.3), t = rnd(0.62, 0.8), x0 = x + rnd(-0.06, 0.06) * m;
      // Starts partway up at the edge of the screen's lower half, so it doesn't cross the lyrics.
      const y0 = Math.min(H, y + m * 0.75), drag = 1.4, k = (1 - Math.exp(-drag * t)) / drag;
      born(pools.works, x0, y0, (x - x0) / k, (y - y0) / k, delay, t + 0.05, 3.2 * U, 0.22, 0.001, drag, 0, Math.random(), 1, 1.6, 0);
      rockets.push({ x, y, at: T + delay + t, last: T + delay + t + 0.3 });
    }
    function burst(x, y, power) {
      const p = pools.works, m = Math.min(W, H), c = Math.random(), c2 = c + rnd(0.2, 0.45), kind = Math.random();
      const v = m * rnd(0.42, 0.62) * (0.8 + 0.35 * power), n = Math.round((90 + 80 * strength * power) * (0.5 + 0.5 * amt.fireworks));
      born(p, x, y, 0, 0, 0, 0.55, m * 0.17, 0, 0, 1, 0, c, 0.35, 1.1, 2);
      if (kind < 0.42) {
        // ball with a second colour inside
        for (let i = 0; i < n; i++) {
          const a = rnd(0, 6.283), z = Math.sqrt(1 - Math.pow(rnd(-1, 1), 2)), inner = i % 3 === 0, s = v * z * (inner ? 0.55 : 1) * rnd(0.92, 1.05);
          born(p, x, y, Math.cos(a) * s, Math.sin(a) * s, 0, rnd(1.1, 1.8), rnd(1.9, 2.9) * U, 0.17, 170 * U, 2.3, 0, inner ? c2 : c, 1, 1.9, 3);
        }
      } else if (kind < 0.68) {
        // willow: long golden trails that hang and fall
        for (let i = 0; i < n * 0.75; i++) {
          const a = rnd(0, 6.283), s = v * 0.82 * Math.sqrt(Math.random());
          born(p, x, y, Math.cos(a) * s, Math.sin(a) * s - 40 * U, 0, rnd(1.7, 2.7), rnd(1.6, 2.5) * U, 0.42, 200 * U, 1.7, 3 * U, c + rnd(-0.04, 0.04), 0.9, 1.35, 3);
        }
      } else if (kind < 0.86) {
        // two tilted rings
        const tilt = rnd(0, 3.14), sq = rnd(0.25, 0.6), ct = Math.cos(tilt), st = Math.sin(tilt);
        for (let i = 0; i < n * 0.8; i++) {
          const o = i % 2, a = (i / (n * 0.8)) * 12.566, r = o ? v * 0.55 : v, px = Math.cos(a) * r, py = Math.sin(a) * r * (o ? 0.95 : sq);
          born(p, x, y, px * ct - py * st, px * st + py * ct, 0, rnd(1.1, 1.5), 2.6 * U, 0.15, 130 * U, 2.2, 0, o ? c2 : c, 1, 2, 3);
        }
      } else {
        // palm: few thick arms, each ending in a crackle
        for (let i = 0; i < 13; i++) {
          const a = (i / 13) * 6.283 + rnd(-0.12, 0.12), s = v * rnd(0.85, 1.05), vx = Math.cos(a) * s, vy = Math.sin(a) * s;
          born(p, x, y, vx, vy, 0, 1.3, 4.2 * U, 0.32, 150 * U, 2.1, 0, c, 1, 2, 3);
          const k = (1 - Math.exp(-2.1 * 0.85)) / 2.1, vt = (150 * U) / 2.1, ex = x + vx * k, ey = y + (vy - vt) * k + vt * 0.85;
          for (let j = 0; j < 7; j++) {
            const b = rnd(0, 6.283), q = rnd(30, 150) * U;
            born(p, ex, ey, Math.cos(b) * q, Math.sin(b) * q, 0.85 + rnd(0, 0.12), rnd(0.35, 0.8), 1.9 * U, 0.08, 120 * U, 2.4, 0, c2, 1, 2.4, 3);
          }
        }
      }
    }
    let emberDue = 0;
    function ember(burstPower) {
      const m = Math.min(W, H), r = Math.random(), p = pools.embers, big = Math.random();
      let x, y, vx, vy;
      if (r < 0.62) {
        const f = Math.random();
        x = (f < 0.5 ? 2 * f * f : 1 - 2 * (1 - f) * (1 - f)) * W * 1.04 - W * 0.02;
        y = H + 8 * U;
        vx = rnd(-50, 50) * U;
        vy = -rnd(120, 420) * U * (1 + burstPower * 1.5);
      } else {
        const left = r < 0.81;
        x = left ? -6 * U : W + 6 * U;
        y = H * rnd(0.35, 1.02);
        vx = (left ? 1 : -1) * rnd(20, 130) * U * (1 + burstPower);
        vy = -rnd(60, 260) * U;
      }
      const life = rnd(1.8, 4.6), c = Math.random() * 0.8;
      if (big > 0.965) born(p, x, y, vx * 0.6, vy * 0.7, 0, life * 1.2, rnd(14, 34) * U, 0, -40 * U, 0.7, 26 * U, c, 0, 0.09, 1); // out of focus, close by
      else born(p, x, y, vx, vy, rnd(0, 0.12), life, (big > 0.75 ? rnd(4, 7) : rnd(2, 3.8)) * U, rnd(0.08, 0.2), -rnd(60, 150) * U, 0.95, rnd(14, 38) * U, c, 0.65, rnd(0.9, 2), 0);
    }

    // ---- song change
    let song = null; // { image, title, artist, coverAt, cardAt, text, at }
    let coverAt = -99, cardAt = -99, cardY = 0.2, cardBox = null, broke = true;
    let paperAt = -99, paperSeed = 0;
    const BREAK = 0.62, COVER_LEN = 3.1, CARD_LEN = 4.6, PAPER_LEN = 4.6;
    function uploadSong() {
      const c = document.createElement("canvas");
      c.width = c.height = 512;
      const x = c.getContext("2d");
      const im = song.image;
      if (im && (im.naturalWidth || im.width)) {
        const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, s = Math.min(w, h);
        x.imageSmoothingQuality = "high";
        x.drawImage(im, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 512, 512);
      } else {
        // no picture: a simple record in the current colours
        const css = (i) => "rgb(" + [0, 1, 2].map((k) => Math.round(255 * Math.pow(colTo[i * 4 + k], 1 / 2.2))).join(",") + ")";
        const gr = x.createLinearGradient(0, 0, 512, 512);
        gr.addColorStop(0, css(0));
        gr.addColorStop(1, css(3));
        x.fillStyle = gr;
        x.fillRect(0, 0, 512, 512);
        x.strokeStyle = "rgba(255,255,255,.85)";
        x.lineWidth = 20;
        x.beginPath();
        x.arc(256, 256, 130, 0, 7);
        x.stroke();
        x.beginPath();
        x.arc(256, 256, 26, 0, 7);
        x.stroke();
      }
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, artTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      cardText();
    }
    function cardText() {
      const hh = Math.min(118 * U, W * 0.16), hw = Math.min(W * 0.44, 450 * U);
      cardBox = { hw, hh, cover: hh - 22 * U };
      const w = Math.max(8, Math.round(hw * 2 - hh * 2)), h = Math.max(8, Math.round(hh * 2));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const x = c.getContext("2d"), room = w * 0.94, k = hh / 118;
      const font = '"Segoe UI Variable Display","Segoe UI","Nirmala UI","Yu Gothic UI","Malgun Gothic","Microsoft YaHei UI",sans-serif';
      x.fillStyle = "#fff";
      x.textBaseline = "alphabetic";
      const cut = (t) => {
        if (x.measureText(t).width <= room) return t;
        const a = Array.from(t);
        while (a.length && x.measureText(a.join("").trimEnd() + "…").width > room) a.pop();
        return a.join("").trimEnd() + "…";
      };
      const title = String(song.title || "").trim(), artist = String(song.artist || "").trim();
      let size = 56 * k;
      const set = (weight, s) => (x.font = `${weight} ${s}px ${font}`);
      set(700, size);
      while (size > 38 * k && x.measureText(title).width > room) set(700, (size -= 2 * k));
      let lines = [title];
      if (x.measureText(title).width > room) {
        set(700, (size = 35 * k));
        const seg = Intl.Segmenter ? Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(title), (s) => s.segment) : title.split(/(?= )/);
        let one = "";
        while (seg.length && x.measureText((one + seg[0]).trimEnd()).width <= room) one += seg.shift();
        lines = one ? [one.trim(), cut(seg.join("").trim())] : [cut(title)];
      }
      if (lines.length < 2) {
        x.fillText(lines[0], 0, h * 0.55);
      } else {
        x.fillText(lines[0], 0, h * 0.435);
        x.fillText(lines[1], 0, h * 0.435 + size * 1.13);
      }
      set(600, 15 * k);
      if ("letterSpacing" in x) x.letterSpacing = 4 * k + "px";
      x.fillText("NOW PLAYING", 0, h * 0.2);
      if ("letterSpacing" in x) x.letterSpacing = "0px";
      set(500, 27 * k);
      x.fillText(cut(artist), 0, h * 0.765);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, textTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.activeTexture(gl.TEXTURE0);
    }
    function throwPaper() {
      program("confetti");
      paperAt = N + 0.1;
      paperSeed = Math.random();
    }
    function songShow(s, cover, card) {
      if (!cover && !card) return;
      song = { image: s.image, title: s.title, artist: s.artist };
      cardY = s.at || (W > H ? 0.22 : 0.17);
      if (!lost && W) uploadSong();
      program("covers");
      program("card");
      coverAt = cover ? N + 0.03 : -99;
      broke = !cover;
      cardAt = card ? N + (cover ? BREAK + 0.02 : 0.03) : -99;
    }
    function shatter() {
      broke = true;
      const x = W / 2, y = H * cardY, m = Math.min(W, H), p = pools.extra;
      ring(x, y, m * 0.62, 1.1, 90 * U, 0.75);
      born(p, x, y, 0, 0, 0, 0.6, m * 0.36, 0, 0, 1, 0, 0.1, 0.4, 0.55, 2);
      for (let i = 0; i < 130; i++) {
        const a = rnd(0, 6.283), v = m * rnd(0.15, 1.1);
        born(p, x + Math.cos(a) * m * 0.1, y + Math.sin(a) * m * 0.1, Math.cos(a) * v, Math.sin(a) * v, 0, rnd(0.6, 1.8), rnd(1.4, 3) * U, 0.09, 380 * U, 2, 0, Math.random(), 1, 1.8, 3);
      }
    }

    // ---- what beats and drops set off
    const lastAt = { ring: -9, ink: -9, bolt: -9, work: -9, drops: -9, line: -9 };
    const on = (id) => gain[id] > 0.08 && want[id];
    let beatNo = 0;
    function emptyPools() {
      if (!pools) return;
      for (const p of Object.values(pools)) {
        for (let i = 0; i < p.cap; i++) p.data[i * 16 + 4] = -1e6;
        p.fresh = p.cap;
        p.until = 0;
      }
    }
    function onBeat(power) {
      beatNo++;
      const m = Math.min(W, H), quiet = calm.matches;
      if (on("shockwave") && N - lastAt.ring > (quiet ? 1.5 : 0.36)) {
        lastAt.ring = N;
        const big = beatNo % 4 === 1, k = 0.7 + 0.3 * amt.shockwave, l = shine("shockwave");
        if (big) ring(W / 2, H * 1.02, m * (0.62 + 0.3 * power) * k, 1.7, 105 * U, (0.32 + 0.4 * power) * l, 0.72);
        else ring(Math.random() < 0.5 ? rnd(-0.01, 0.07) * W : rnd(0.93, 1.01) * W, H * rnd(0.12, 0.95), m * rnd(0.2, 0.36) * k, 1.35, 84 * U, (0.5 + 0.4 * power) * l);
      }
      if (on("frames") && N - lastAt.line > (quiet ? 2 : 0.36)) (lastAt.line = N), runIn(power * (0.6 + 0.4 * amt.frames));
      if (on("embers") && !quiet) for (let i = 0, n = (10 + 46 * power * strength) * amt.embers; i < n; i++) ember(power);
      if (on("droplets") && !quiet && N - lastAt.drops > 0.5 / clamp(amt.droplets, 0.5, 1.6) && power > 0.35 * Math.min(1, react)) {
        lastAt.drops = N;
        spatter(power * (0.8 + 0.3 * strength));
        if (amt.droplets * power > 1) spatter(power * 0.7);
      }
      if (on("ink") && N - lastAt.ink > ((quiet ? 2.5 : 0.62) - 0.2 * strength) / clamp(amt.ink, 0.4, 1.6)) {
        lastAt.ink = N;
        splash(power);
      }
      if (on("lightning") && !quiet && N - lastAt.bolt > (1.5 - 0.7 * strength) / clamp(amt.lightning, 0.4, 1.6) && (A.level > 0.42 || power > 0.75) && Math.random() < 0.35 + 0.5 * A.level) {
        lastAt.bolt = N;
        strike((0.7 + 0.4 * power) * shine("lightning"));
      }
    }
    function onDrop() {
      dropRaw = 1;
      const m = Math.min(W, H), quiet = calm.matches;
      if (on("shockwave")) {
        ring(W / 2, H * 0.5, Math.hypot(W, H) * 0.62, 2.1, 190 * U, 1.1);
        if (!quiet) ring(W / 2, H * 0.5, Math.hypot(W, H) * 0.55, 2.3, 130 * U, 0.6, 1, 0.2);
      }
      if (quiet) return;
      if (on("embers")) for (let i = 0; i < 320 * Math.min(1.6, amt.embers); i++) ember(rnd(0.6, 2));
      if (on("frames")) runIn(1.2), (lastAt.line = N);
      if (on("droplets")) for (let i = 0; i < 4; i++) spatter(1.1);
      if (on("ink")) splash(1.2), splash(1.2), splash(1);
      if (on("lightning")) strike(1.2 * shine("lightning")), strike(1.1 * shine("lightning")), (lastAt.bolt = N);
      if (on("fireworks")) {
        for (const x of [0.12, 0.88]) burst(x * W, H * rnd(0.12, 0.26), 1.1);
        for (let i = 0; i < 4; i++) launch(0.1 + i * 0.22);
      }
    }

    // ---- one frame
    function smooth(k, to, up, down, dt) {
      A[k] += (to - A[k]) * (1 - Math.exp(-dt * (to > A[k] ? up : down)));
    }
    function takeAudio(a, ms, dt) {
      let demoing = false;
      for (const id of IDS) if (demo[id] > N) demoing = true;
      if (demoing) {
        const s = simulate(ms);
        if (!a || a.level < 0.15) a = s;
        else if (s.beat) beatDue = true;
      }
      bgA = a;
      smooth("level", a ? a.level || 0 : 0, 6, 2.5, dt);
      smooth("bass", a ? a.bass || 0 : 0, 26, 7, dt);
      smooth("mid", a ? a.mid || 0 : 0, 18, 7, dt);
      smooth("treble", a ? a.treble || 0 : 0, 24, 9, dt);
      smooth("pulse", clamp((a ? a.pulse || 0 : 0) * react, 0, 1.3), 40, 11, dt);
      const bins = a && a.bins, wv = a && a.wave;
      const up = 1 - Math.exp(-dt * 26), dn = 1 - Math.exp(-dt * 8);
      for (let i = 0; i < BINS; i++) {
        const v = bins ? clamp(+bins[i] || 0, 0, 1) : 0, c = binNow[i];
        const n = (binNow[i] = c + (v - c) * (v > c ? up : dn));
        if (n >= binNow[BINS + i]) (binNow[BINS + i] = n), (peakHold[i] = 0.45);
        else if ((peakHold[i] -= dt) < 0) binNow[BINS + i] = Math.max(n, binNow[BINS + i] - dt * 0.5 * (1 - peakHold[i]));
      }
      // The echoes are past waves, stored about 60 times a second.
      waveClock += dt;
      if (waveClock >= 0.014) {
        waveClock = Math.min(waveClock - 0.014, 0.014);
        waveHead = (waveHead + 1) % ROWS;
        const n = wv ? wv.length : 0;
        for (let i = 0; i < WAVE; i++) {
          let v = 0;
          if (n > 3) {
            const x = (i / (WAVE - 1)) * (n - 1), k = Math.min(n - 2, x | 0), f = x - k;
            const p0 = wv[Math.max(0, k - 1)], p1 = wv[k], p2 = wv[k + 1], p3 = wv[Math.min(n - 1, k + 2)];
            v = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
          }
          waveRow[i] += (clamp(v, -1.2, 1.2) - waveRow[i]) * 0.55;
        }
        gl.activeTexture(gl.TEXTURE2);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, waveHead, WAVE, 1, gl.RED, gl.FLOAT, waveRow);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BINS, 2, gl.RED, gl.FLOAT, binNow);
      gl.activeTexture(gl.TEXTURE0);
    }
    function quad(p, x, y, w, h) {
      gl.uniform4f(p.u.Q, x, y, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function into(t) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
      gl.viewport(0, 0, t ? t.w : W, t ? t.h : H);
    }
    function wipe() {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    let idle = true, blank = true;
    // Beats faster than about 3 a second are blended together, so big areas never strobe.
    const even = { bass: 0, pulse: 0, level: 0, up: false, last: 0, gap: 1, mix: 0 };
    function steady(dt) {
      const k = 1 - Math.exp(-dt * 1.8);
      for (const id of ["bass", "pulse", "level"]) even[id] += (A[id] - even[id]) * k;
      const lead = Math.max(A.bass - even.bass, A.pulse - even.pulse);
      if (!even.up && lead > 0.08) (even.gap += (Math.min(1, N - even.last) - even.gap) * 0.4), (even.last = N), (even.up = true);
      else if (even.up && lead < 0) even.up = false;
      if (N - even.last > even.gap) even.gap += dt * 0.5; // calms down again once the fast part is over
      const to = clamp((0.37 - even.gap) / 0.1, 0, 1) * 0.75;
      even.mix += (to - even.mix) * (1 - Math.exp(-dt * 4));
    }
    const evened = (id) => A[id] + (even[id] - A[id]) * even.mix;
    function frame(audio, ms) {
      if (dead || lost || !W) return false;
      if (ms == null) ms = performance.now();
      if (audio) {
        if (audio.beat) beatDue = true;
        if (audio.drop) dropDue = true;
      }
      // Keep to maxFps even on a very fast monitor.
      if (ms < dueMs - 2 && dueMs - ms < 200) return false;
      dueMs = Math.max(dueMs + gap, ms + gap * 0.5);
      if (ms - dueMs > 100) dueMs = ms + gap;
      const dt = clamp((ms - lastMs) / 1000, 0.001, 0.05);
      const ds = dt * speed; // for everything that moves by itself
      lastMs = ms;
      N += dt;
      T += ds;
      const slow = calm.matches ? 0.35 : 1;

      takeAudio(audio, ms, dt);
      steady(dt);
      strength += (strengthTo - strength) * (1 - Math.exp(-dt * 4));
      const ck = 1 - Math.exp(-dt * 3.2);
      for (let i = 0; i < 24; i++) col[i] += (colTo[i] - col[i]) * ck;
      reach += (reachTo - reach) * ck;
      for (let i = 0; i < 4; i++) sides[i] += (sidesTo[i] - sides[i]) * ck;

      let any = false;
      for (const id of IDS) {
        const to = demo[id] > N || (want[id] && bgA) ? 1 : 0;
        gain[id] += clamp(to - gain[id], -dt / 0.8, dt / 0.6);
        if (gain[id] > 0.001) any = true;
      }

      if (dropDue && N - lastDrop > 4) (lastDrop = N), onDrop(), (beatDue = false), (lastBeat = N);
      if (beatDue && N - lastBeat > 0.16) (lastBeat = N), onBeat(clamp(clamp((bgA ? bgA.pulse : 0) * 0.6 + A.bass * 0.5, 0.2, 1) * react, 0.15, 1.3));
      beatDue = dropDue = false;
      dropRaw *= Math.exp(-dt * 0.75);
      drop += (dropRaw - drop) * (1 - Math.exp(-dt * 5)); // rises softly, no flash

      const amount = 0.35 + 0.8 * strength, bright = 0.42 + 0.72 * strength;
      const s = (id) => { const v = gain[id]; return v * v * (3 - 2 * v) * bright * shine(id); };
      flow += ds * slow * (0.28 + 0.9 * A.level + 1.3 * A.bass + 1.4 * drop);
      warpFast += ((0.05 + 0.2 * A.level + 0.35 * A.bass + 1.1 * drop) * slow - warpFast) * (1 - Math.exp(-dt * 3));
      warpClock += ds * warpFast;
      rainClock += ds * slow * (0.75 + 0.45 * A.level + 0.5 * drop);
      petalClock += ds * slow * (0.8 + 0.7 * A.bass + 1.5 * drop);
      cometClock = (cometClock + ds * slow * (0.05 + 0.05 * A.level + 0.12 * drop)) % 1;
      airClock += ds * slow * (0.7 + 0.8 * A.bass + 2 * drop);
      smokeClock += ds * slow * (0.8 + 0.7 * A.level + 1.2 * drop);
      wind += ((0.05 + 0.1 * A.bass + 0.25 * drop) * Math.sin(T * 0.21) - wind) * dt;

      // Things that appear over time
      const e = gain.embers;
      if (e > 0.05 && (demo.embers > N || (want.embers && bgA))) {
        emberDue += ds * slow * e * amount * amt.embers * (26 + 150 * A.level * A.level + 90 * A.bass + 160 * drop);
        while (emberDue > 1) emberDue--, ember(0);
      }
      if (on("fireworks")) {
        const every = ((1.25 - 0.75 * strength) * (calm.matches ? 3 : 1) * (1.5 - A.level)) / clamp(amt.fireworks, 0.3, 1.8);
        if (N - lastAt.work > every && A.level > 0.12) (lastAt.work = N), launch(0), strength > 0.75 && A.level > 0.6 && launch(0.12);
      }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        if (T >= r.last || (T >= r.at - 0.1 && N - lastBeat < 0.03)) rockets.splice(i, 1), burst(r.x, r.y, 0.6 + 0.5 * A.bass);
      }
      if (!broke && N - coverAt > BREAK) shatter();

      const coverOn = N - coverAt < COVER_LEN, cardOn = N - cardAt < CARD_LEN && N >= cardAt, paperOn = N - paperAt < PAPER_LEN;
      const live = Object.values(pools).some((p) => T < p.until) || rings.length || inks.length || lines.length;
      idle = !any && !live && !coverOn && !paperOn && !(N - cardAt < CARD_LEN);
      if (idle) {
        if (!blank) (into(null), wipe(), (blank = true));
        return true;
      }
      blank = false;

      g[0] = W; g[1] = H; g[2] = U; g[3] = T;
      g[4] = evened("bass"); g[5] = A.mid; g[6] = A.treble; g[7] = evened("pulse");
      g[8] = evened("level"); g[9] = drop; g[10] = strength; g[11] = flow;
      g[12] = T * 0.012;
      g.set(col, 16);
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, g);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // ---- soft light
      const m = Math.min(W, H);
      let p;
      into(soft);
      wipe();
      if (gain.wash > 0.001 && (p = use("wash"))) gl.uniform4f(p.u.K, s("wash"), 0, 0, 0), quad(p, 0, 0, W, H);
      if (gain.aurora > 0.001 && (p = use("aurora"))) {
        const h = Math.min(H * 0.46, W * 0.75) * (0.8 + 0.2 * amt.aurora);
        gl.uniform4f(p.u.K, s("aurora"), h, 0, 0);
        quad(p, 0, 0, W, h);
      }
      if (gain.edge > 0.001 && (p = use("edge"))) {
        const d = m * Math.min(0.49, 0.17 * reach * (0.8 + 0.2 * amt.edge));
        gl.uniform4f(p.u.K, s("edge"), d, 0, 0);
        gl.uniform4fv(p.u.E, sides);
        quad(p, 0, 0, W, d);
        quad(p, 0, H - d, W, d);
        quad(p, 0, d, d, H - 2 * d);
        quad(p, W - d, d, d, H - 2 * d);
      }

      if (gain.smoke > 0.001 && (p = use("smoke"))) {
        const h = Math.min(H * 0.5, m * 0.62) * (0.8 + 0.2 * amt.smoke);
        gl.uniform4f(p.u.K, s("smoke"), smokeClock, h, 0);
        quad(p, 0, H - h, W, h);
      }

      // ---- sharp light
      into(scene);
      wipe();
      if (gain.bars > 0.001 && (p = use("bars"))) {
        const n = W / U > 1500 ? 96 : 64, hh = Math.min(H * 0.24, m * 0.27) * (0.75 + 0.25 * amt.bars), base = H - m * 0.045;
        gl.uniform4f(p.u.K, s("bars"), n, hh * (0.7 + 0.35 * strength), base);
        quad(p, 0, base - hh * 1.25, W, H - base + hh * 1.25);
      }
      if (gain.wave > 0.001 && (p = use("wave"))) {
        const amp = m * 0.15 * (0.65 + 0.6 * strength) * (0.65 + 0.35 * amt.wave), y = H - m * 0.135, top = y - amp * 2.1 - 60 * U;
        gl.uniform4f(p.u.K, s("wave"), 0, 0, 0);
        gl.uniform1f(p.u.row, waveHead);
        gl.uniform4f(p.u.W, y, amp, 3 * U, 0);
        quad(p, 0, top, W, H - top);
      }
      if (gain.bokeh > 0.001 && (p = use("bokeh"))) {
        gl.uniform4f(p.u.K, s("bokeh"), airClock, 0, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(34 * amount * amt.bokeh));
      }
      if (gain.comets > 0.001 && (p = use("comets"))) {
        const t = 120 * U;
        gl.uniform4f(p.u.K, s("comets"), cometClock, 330 * U * (0.5 + 0.5 * amt.comets), 0);
        quad(p, 0, 0, W, t);
        quad(p, 0, H - t, W, t);
        quad(p, 0, t, t, H - 2 * t);
        quad(p, W - t, t, t, H - 2 * t);
      }
      for (let i = lines.length - 1; i >= 0; i--) if (T - lines[i].born > lines[i].life) lines.splice(i, 1);
      if (lines.length && (p = use("frames"))) {
        s2.fill(0);
        let far = 0;
        lines.forEach((f, i) => {
          const u = (T - f.born) / f.life, at = (1 - Math.pow(1 - u, 3)) * f.reach;
          far = Math.max(far, at);
          s2.set([at, f.bright * Math.pow(1 - u, 1.7) * Math.min(1, u * 14), (1.3 + 2.6 * (1 - u)) * U, f.colour], i * 4);
        });
        far = Math.min(m / 2, far * 1.5 + 60 * U); // the corners are round, so they reach a little further in
        gl.uniform4f(p.u.K, bright * shine("frames"), 0, 0, 0);
        gl.uniform4fv(p.u.S, s2);
        quad(p, 0, 0, W, far);
        quad(p, 0, H - far, W, far);
        quad(p, 0, far, far, H - 2 * far);
        quad(p, W - far, far, far, H - 2 * far);
      }
      for (let i = inks.length - 1; i >= 0; i--) if (T - inks[i].born > inks[i].life) inks.splice(i, 1);
      if (inks.length && (p = use("ink"))) {
        gl.uniform4f(p.u.K, bright * shine("ink"), 0, 0, 0);
        for (const k of inks) {
          gl.uniform4f(p.u.I, (T - k.born) / k.life, k.seed, k.colour, k.spin);
          quad(p, k.x - k.s, k.y - k.s, k.s * 2, k.s * 2);
        }
      }
      if (gain.warp > 0.001 && (p = use("warp"))) {
        gl.uniform4f(p.u.K, s("warp"), 0, 0, 0);
        gl.uniform4f(p.u.I, warpClock, 0.05 + warpFast * 0.5, 0.75 + 0.7 * A.level + drop, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(560 * amount * amt.warp));
      }
      if (gain.rain > 0.001 && (p = use("rain"))) {
        const n = Math.round(260 * amount * amt.rain * (0.7 + 0.5 * A.level));
        gl.uniform4f(p.u.K, s("rain") * (0.8 + 0.4 * A.pulse), 0, 0, 0);
        for (let k = 0; k < 3; k++) {
          gl.uniform4f(p.u.I, rainClock, k, 0.09, 0);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k === 2 ? n * 5 : n);
        }
      }
      if (gain.sparkles > 0.001 && (p = use("sparkles"))) {
        gl.uniform4f(p.u.K, s("sparkles") * 1.1, airClock, 0, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(150 * amount * amt.sparkles));
      }
      drawPool(pools.embers, bright * shine("embers") * (0.8 + 0.5 * A.pulse) * Math.min(1, gain.embers * 2 + 0.0001));
      drawPool(pools.works, bright * 1.15 * shine("fireworks"));
      drawPool(pools.drops, bright * 1.1 * shine("droplets"));
      for (let i = rings.length - 1; i >= 0; i--) if (T - rings[i].born > rings[i].life) rings.splice(i, 1);
      if (rings.length && (p = use("shock"))) {
        for (let i = 0; i < rings.length; i++) {
          const r = rings[i], f = clamp((T - r.born) / r.life, 0, 1), o = i * 4, k = 1 - Math.pow(1 - f, 2.6);
          s0[o] = r.x; s0[o + 1] = r.y; s0[o + 2] = r.reach * k; s0[o + 3] = r.width * (0.35 + 0.65 * k);
          s1[o] = r.colour; s1[o + 1] = T < r.born ? 0 : r.bright * Math.pow(1 - f, 1.5) * Math.min(1, f * 14); s1[o + 2] = r.seed; s1[o + 3] = r.flat;
        }
        gl.uniform4f(p.u.K, bright * 1.1, 0, 0, 0);
        gl.uniform4fv(p.u.S0, s0);
        gl.uniform4fv(p.u.S1, s1);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 258, rings.length);
      }
      for (const b of bolts)
        if (N - b.born < 0.75 && (p = use("bolt"))) {
          gl.bindVertexArray(b.vao);
          gl.uniform4f(p.u.K, bright * b.bright, 0, 0, 0);
          gl.uniform4f(p.u.I, N - b.born, b.colour, 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, b.n);
          gl.bindVertexArray(null);
        }
      if (gain.petals > 0.001 && (p = use("petals"))) {
        gl.uniform4f(p.u.K, gain.petals * Math.min(1, 0.4 + 0.6 * amt.petals), 0, 0, 0);
        gl.uniform4f(p.u.I, petalClock, wind, 0, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(88 * amount * amt.petals));
      }
      if (paperOn && (p = use("confetti"))) {
        gl.uniform4f(p.u.K, 1, 0, 0, 0);
        gl.uniform4f(p.u.I, N - paperAt, paperSeed, 0, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2 * Math.round((70 + 50 * strength) * amt.confetti));
      }
      if (cardOn && (p = use("card"))) {
        const c = cardBox, mg = 46 * U;
        gl.uniform4f(p.u.K, 1, 0, 0, 0);
        gl.uniform4f(p.u.Q, W / 2, H * cardY, c.hw, c.hh);
        gl.uniform4f(p.u.I, N - cardAt, CARD_LEN, mg, c.cover);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      if (coverOn && (p = use("covers"))) {
        gl.bindVertexArray(coverVao);
        gl.uniform4f(p.u.K, 1, 0, BREAK, 0);
        gl.uniform4f(p.u.I, W / 2, H * cardY, m * 0.27, N - coverAt);
        gl.drawArrays(gl.TRIANGLES, 0, coverCount);
        gl.bindVertexArray(null);
      }
      drawPool(pools.extra, bright * 1.1);

      // ---- glow, then onto the page
      gl.disable(gl.BLEND);
      const dn = use("down");
      if (dn) {
        let src = scene;
        for (const l of levels) {
          into(l);
          gl.bindTexture(gl.TEXTURE_2D, src.tex);
          gl.uniform4f(dn.u.K, 1 / src.w, 1 / src.h, src === scene ? 0.78 : 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          src = l;
        }
        const u = use("up");
        if (u) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          for (let i = levels.length - 2; i >= 0; i--) {
            into(levels[i]);
            gl.bindTexture(gl.TEXTURE_2D, levels[i + 1].tex);
            gl.uniform4f(u.u.K, 1 / levels[i + 1].w, 1 / levels[i + 1].h, 0.8, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          gl.disable(gl.BLEND);
        }
      }
      into(null);
      if ((p = use("comp"))) {
        gl.bindTexture(gl.TEXTURE_2D, scene.tex);
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, levels[0].tex);
        gl.activeTexture(gl.TEXTURE6);
        gl.bindTexture(gl.TEXTURE_2D, soft.tex);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform4f(p.u.K, 0.34, 1.15, 0.38, 0); // the last one keeps light visible on bright wallpapers
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else wipe();
      return true;
    }

    // ---- public
    let size = null; // the last resize, for a change of quality
    const api = {
      // o: any part of settings.fx (see catalog.js)
      set(o) {
        if (!o) return;
        if (o.on) for (const id of IDS) (want[id] = o.on.includes(id) ? 1 : 0), want[id] && !lost && SH[id] && program(id);
        if (o.on && !lost) {
          if (want.embers || want.fireworks || want.lightning || want.droplets) program("pool");
          if (want.shockwave || want.covers || want.droplets) program("shock");
          if (want.lightning) program("bolt");
        }
        if (o.strength != null) strengthTo = clamp(+o.strength / 100 || 0, 0, 1);
        const part = (v, id) => clamp(+v / 100, LOOKS.RANGES[id][0] / 100, LOOKS.RANGES[id][1] / 100);
        if (o.speed != null) speed = part(o.speed, "speed");
        if (o.beat != null) react = part(o.beat, "beat");
        if (o.reach != null) reachTo = part(o.reach, "reach");
        if (o.sides) ["left", "top", "right", "bottom"].forEach((k, i) => (sidesTo[i] = o.sides[k] === false ? 0 : 1));
        if (o.amt) for (const id of IDS) amt[id] = o.amt[id] ? part(o.amt[id], "amt") : 1;
        if (T < 1.05) (reach = reachTo), sides.splice(0, 4, ...sidesTo);
      },
      // "light" draws half the detail, for slower PCs.
      quality(q) {
        const k = q === "light" ? 0.5 : 1;
        if (k === (opts.quality || 1)) return;
        opts.quality = k;
        if (size) api.resize(...size);
      },
      colors(list) {
        const c = (list || []).filter(Boolean).slice(0, 5).map(hexToLight);
        if (!c.length) return;
        for (let i = 0; i < 6; i++) {
          const x = (i / 6) * c.length, k = Math.floor(x), f = x - k, a = c[k % c.length], b = c[(k + 1) % c.length];
          for (let j = 0; j < 3; j++) colTo[i * 4 + j] = a[j] + (b[j] - a[j]) * f;
        }
        if (T < 1.05) col.set(colTo);
      },
      frame,
      resize(w, h, dpr) {
        size = [w, h, dpr];
        let k = (dpr || 1) * (opts.scale || 1) * (opts.quality || 1);
        k *= Math.min(1, Math.sqrt(3.8e6 / Math.max(1, w * h * k * k))); // 4K is drawn at 1440p size: it's all glow
        const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
        if (nw === W && nh === H) return;
        W = canvas.width = nw;
        H = canvas.height = nh;
        U = clamp(Math.min(W, H) / 1080, 0.3, 3);
        rings.length = inks.length = rockets.length = lines.length = 0;
        if (lost) return;
        emptyPools(); // their places were in the old size
        makeTargets();
        if (song) cardText();
      },
      trigger(what, o) {
        o = o || {};
        if (what === "song") {
          if (want.confetti) throwPaper();
          songShow(o, want.covers, want.card);
        }
        else if (what === "effect") {
          const id = o.id;
          if (!(id in gain)) return;
          if (id === "confetti") return lost ? undefined : throwPaper();
          if (id === "covers" || id === "card") return songShow(song && song.title ? { ...song, ...o } : { image: o.image, title: o.title || "Song title", artist: o.artist || "Artist" }, id === "covers", id === "card");
          demo[id] = N + (LOOKS.EFFECTS[id].group === "always" ? 5 : 3.6);
          gain[id] = Math.max(gain[id], 0.1);
          if (lost) return;
          if (SH[id]) program(id);
          program("pool");
          if (id === "shockwave") ring(W / 2, H * 0.98, Math.min(W, H) * 0.8, 1.6, 80 * U, 1, 0.8), ring(W * 0.06, H * 0.4, Math.min(W, H) * 0.35, 1.3, 46 * U, 0.8, 1, 0.45), ring(W * 0.94, H * 0.6, Math.min(W, H) * 0.35, 1.3, 46 * U, 0.8, 1, 0.9);
          if (id === "fireworks") launch(0), launch(0.35), launch(0.7);
          if (id === "ink") splash(1), splash(0.8);
          if (id === "droplets") program("shock"), spatter(1), spatter(0.8);
          if (id === "frames") runIn(1);
          if (id === "lightning") program("bolt"), strike(1);
          if (id === "embers") for (let i = 0; i < 160; i++) ember(rnd(0.3, 1.4));
        }
      },
      clear() {
        for (const id of IDS) (gain[id] = 0), (demo[id] = 0);
        rings.length = inks.length = rockets.length = lines.length = 0;
        coverAt = cardAt = paperAt = -99;
        broke = true;
        if (lost || dead || !pools) return;
        emptyPools();
        for (const b of bolts) b.born = -9;
        if (W) into(null), wipe();
        idle = blank = true;
      },
      destroy() {
        if (dead) return;
        dead = true;
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.removeEventListener("webglcontextrestored", onBack);
        // The canvas itself can be used again with FX.create.
        if (lost) return;
        into(null);
        wipe();
        freeTargets();
        for (const k in progs) gl.deleteProgram(progs[k].id);
        for (const t of [binTex, waveTex, artTex, textTex]) gl.deleteTexture(t);
        for (const b of Object.values(pools).concat(bolts, { buf: coverBuf, vao: coverVao })) gl.deleteBuffer(b.buf), gl.deleteVertexArray(b.vao);
        gl.deleteBuffer(ubo);
      },
      // True when everything has faded out and the caller can stop its loop.
      get idle() { return idle; },
      get lost() { return lost; },
    };
    function onLost(e) {
      e.preventDefault(); // lets the browser bring it back
      lost = true;
      canvas.style.visibility = "hidden"; // a lost canvas is painted solid white
    }
    function onBack() {
      lost = false;
      scene = soft = levels = null;
      rings.length = inks.length = rockets.length = lines.length = 0;
      init();
      blank = false;
      canvas.style.visibility = "";
    }
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onBack);
    init();
    api.colors(["#ff4fa3", "#7a5cff"]);
    return api;
  }

  // ---------------------------------------------------------------- made-up music for previews
  const simBins = new Array(BINS).fill(0), simWave = new Array(96).fill(0);
  const sim = { level: 0, bass: 0, mid: 0, treble: 0, pulse: 0, beat: false, drop: false, bins: simBins, wave: simWave };
  function simulate(ms) {
    const t = ms / 1000, b = t * 2, ph = b - Math.floor(b), n = Math.floor(b), bar = n % 32;
    const calmPart = bar >= 24, k = calmPart ? 0.45 : 1; // a quiet stretch, then it comes back
    sim.pulse = Math.exp(-ph * 3.4) * k;
    sim.beat = ph < 0.07;
    sim.drop = bar === 0 && ph < 0.07 && n > 0;
    sim.level = (0.52 + 0.14 * Math.sin(t * 0.7) + 0.14 * sim.pulse) * (calmPart ? 0.6 : 1);
    sim.bass = clamp(0.2 + sim.pulse * 0.72, 0, 1);
    sim.mid = 0.42 + 0.2 * Math.sin(t * 2.3) + 0.1 * Math.sin(t * 5.1);
    const hat = Math.exp(-((b * 2) % 1) * 4);
    sim.treble = (0.22 + 0.4 * hat) * k;
    for (let i = 0; i < BINS; i++) {
      const f = i / 47, lo = Math.max(0, 1 - f * 3.2), hi = Math.max(0, f - 0.55) * 2;
      sim.bins[i] = clamp(lo * sim.bass + (1 - Math.abs(f - 0.4) * 2) * 0.5 * (0.6 + 0.5 * Math.sin(t * 3.1 + i * 0.8) * Math.sin(t * 1.7 + i * 0.37)) + hi * sim.treble * 0.8 + 0.06 * Math.sin(t * 9 + i * 2.1), 0.02, 1);
    }
    for (let i = 0; i < 96; i++) {
      const x = i / 95;
      sim.wave[i] = (Math.sin(x * 19 + t * 13) * (0.18 + 0.5 * sim.pulse) + Math.sin(x * 43 - t * 21) * 0.2 * sim.mid + Math.sin(x * 97 + t * 37) * 0.16 * sim.treble) * (0.4 + 0.6 * Math.sin(x * Math.PI)) * (calmPart ? 0.6 : 1);
    }
    return sim;
  }

  // The colours for a settings.fx: a ready-made set, your own three, or the album's.
  function resolveColors(look) {
    const c = LOOKS.COLORS[look.color];
    if (c && c.list) return c.list;
    if (look.color === "custom" && Array.isArray(look.custom)) return look.custom;
    return window.GP ? GP.palette() : ["#ff4fa3", "#7a5cff", "#ffb14f"];
  }

  // Auto VJ: a mix that suits together, always the same one for the same song.
  // `loud` effects only join in when the music is lively.
  const MIXES = [
    { on: ["edge", "wave", "embers"], loud: ["shockwave", "fireworks"] },
    { on: ["aurora", "warp"], loud: ["shockwave", "edge"] },
    { on: ["edge", "bars", "embers"], loud: ["lightning", "shockwave"] },
    { on: ["rain", "wash", "edge"], loud: ["lightning", "wave"] },
    { on: ["wave", "aurora"], loud: ["embers", "ink"] },
    { on: ["petals", "edge", "aurora"], loud: ["wave", "shockwave"] },
    { on: ["edge", "bars"], loud: ["ink", "fireworks"] },
    { on: ["warp", "wave", "wash"], loud: ["embers", "shockwave"] },
    { on: ["embers", "aurora", "edge"], loud: ["fireworks", "bars"] },
    { on: ["edge", "comets", "sparkles"], loud: ["droplets", "shockwave"] },
    { on: ["smoke", "embers", "edge"], loud: ["lightning", "frames"] },
    { on: ["bokeh", "aurora", "sparkles"], loud: ["shockwave", "comets"] },
    { on: ["wave", "smoke", "comets"], loud: ["frames", "droplets"] },
  ];
  function autoMix(songKey) {
    let h = 2166136261;
    for (const ch of String(songKey || "")) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return MIXES[(h >>> 0) % MIXES.length];
  }

  return { create, simulate, resolveColors, autoMix };
})();
