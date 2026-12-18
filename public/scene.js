// Live halftone bust: the scan is lit at one pixel per cell, then drawn as a dot grid.
// Your cursor parts the dots like a hand; a patch of static wanders across the statue.
(() => {
  const cv = document.getElementById('gl');
  const B = window.BUST;
  const gl = cv && B && cv.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) return;

  const dec = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
  const P = new Int16Array(dec(B.p)), N = new Int8Array(dec(B.n)), I = new Uint16Array(dec(B.i));

  const MESH_VS = `attribute vec3 p;attribute vec3 n;uniform mat4 V;uniform float Y,O,K;varying vec3 vn;varying float vy;
mat3 ry(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
void main(){vec3 q=ry(Y)*(p/32767.);vn=ry(Y)*(n/127.);vy=q.y;
  vec3 w=q*K+vec3(O,-.98*K/1.9,0.);gl_Position=V*vec4(w,1.);}`;
  const MESH_FS = `precision highp float;varying vec3 vn;varying float vy;
void main(){vec3 n=normalize(vn);vec3 l=normalize(vec3(-.5,.55,.7));
  float d=max(dot(n,l),0.);float f=max(dot(n,normalize(vec3(.6,.1,.5))),0.);
  float rim=pow(1.-max(n.z,0.),2.5);
  float L=.06+.92*pow(d,.9)+.18*f+.22*rim;L*=smoothstep(-.2,.15,vy);
  gl_FragColor=vec4(vec3(clamp(L,0.,1.)),1.);}`;
  const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const DOTS = `precision highp float;
uniform sampler2D S;uniform vec2 R,G,Ip;uniform vec3 Tr[8];uniform float T,C,Rr,D;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float L(vec2 q){return texture2D(S,(floor(q/C)+.5)/G).r;}
float seg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.));}
// the backdrop: a huge engraved coin with a Z, drawn very dark
float coin(vec2 fc){
  vec2 q=(fc-vec2(.5*R.x,.47*R.y))/(R.y*.66);
  float r=length(q),a=atan(q.y,q.x);
  float disc=smoothstep(1.,.985,r);
  float rim=smoothstep(.885,.9,r)*(.55+.45*step(0.,sin(a*150.)));
  float inner=smoothstep(.86,.85,r)*smoothstep(.8,.81,r);
  float gl=.5+.5*sin(r*90.+5.*sin(a*9.)+3.*sin(r*12.));
  float g2=.5+.5*sin(r*61.-4.*sin(a*7.+1.));
  float z=min(min(seg(q,vec2(-.36,.36),vec2(.36,.36)),seg(q,vec2(.36,.36),vec2(-.36,-.36))),seg(q,vec2(-.36,-.36),vec2(.36,-.36)));
  float zm=smoothstep(.085,.07,z);float zs=smoothstep(.11,.085,z)*(1.-zm);
  float light=.55+.45*clamp(dot(q,vec2(-.6,.7)),-1.,1.);
  float v=disc*(.18+.22*gl*g2*(1.-zm)+.75*zm*light+.5*rim+.35*inner)*(1.-.6*zs);
  return v*(.75+.25*light);}
void main(){
  vec2 fc=gl_FragCoord.xy;
  // a slow patch of static wandering across the statue,
  vec2 ip=fc-Ip;float blob=vn(fc/(R.y*.09)+vec2(T*.15,-T*.1));
  float patchy=smoothstep(.62,.35,length(ip/vec2(R.y*.24,R.y*.13))+.35*(blob-.5));
  float rag=step(.35,vn(vec2(fc.y/3.,T*9.)));
  vec2 g0=fc;g0.x+=(h(vec2(floor(fc.y/4.),floor(T*10.)))-.5)*C*4.*patchy*rag;
  vec2 cell=floor(g0/C),cc=(cell+.5)*C;
  // the hand: dots stay round on the grid, the picture under them bends away and they shrink
  vec2 f=cc;float clear=0.;
  for(int k=0;k<8;k++){vec3 tp=Tr[k];vec2 dm=cc-tp.xy;float g=exp(-dot(dm,dm)/(Rr*Rr))*tp.z;
    f-=dm*.6*g;clear=max(clear,g);}
  float stat=patchy*rag*(1.-clear);
  float l=L(f);
  float bust=step(.03,l);
  float bg=coin(cc)*.24;
  float lv=mix(bg,l,bust);
  float r=sqrt(lv)*.62*C*(1.-.65*smoothstep(.2,1.,clear));
  float dotv=smoothstep(r+.7,r-.7,length(g0-cc))*step(.01,lv)*mix(.62,1.,bust);
  float fine=step(h(fc+fract(T*7.31)*97.),texture2D(S,g0/R).r*1.2);
  float v=mix(dotv,fine,stat)*D;
  gl_FragColor=vec4(vec3(.957,.925,.866)*v,1.);}`;

  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
  const prog = (v, f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); return p; };
  const pm = prog(MESH_VS, MESH_FS), pd = prog(VS, DOTS);
  const buf = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
  const bp = buf(P), bn = buf(N), bi = buf(I, gl.ELEMENT_ARRAY_BUFFER), bq = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const u = (p, n) => gl.getUniformLocation(p, n);
  const attr = (p, name, b, size, type) => { const l = gl.getAttribLocation(p, name); if (l < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, type, false, 0, 0); };

  const tex = gl.createTexture(), fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
  let W = 0, H = 0, C = 6, gw = 0, gh = 0;
  const resize = () => {
    const d = Math.min(devicePixelRatio || 1, 2);
    W = cv.width = Math.floor(innerWidth * d); H = cv.height = Math.floor(innerHeight * d);
    C = Math.round((innerWidth < 800 ? 4 : 5) * d);
    gw = Math.ceil(W / C); gh = Math.ceil(H / C);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, gw, gh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
  };
  addEventListener('resize', resize); resize();

  // perspective with the camera pulled back to z = 3.2
  const view = (asp) => {
    const f = 1 / Math.tan(0.36), n = 0.1, fa = 20, A = (fa + n) / (n - fa), Bz = (2 * fa * n) / (n - fa), z = 3.2;
    return new Float32Array([f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, A, -1, 0, 0, -A * z + Bz, z]);
  };

  let mx = -1, my = -1, lastMove = -1e9;
  addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; lastMove = performance.now(); });
  document.addEventListener('pointerleave', () => { lastMove = -1e9; });

  const sections = [...document.querySelectorAll('[data-scene]')];
  const home = sections.length > 0;
  const sideOf = (el) => (!el ? 0 : el.dataset.off !== undefined ? Number(el.dataset.off) : el.classList.contains('end') ? 0 : el.classList.contains('right') ? -1 : 1);
  const progress = () => {
    if (!home) return [0, 0];
    const mid = scrollY + innerHeight * 0.5;
    for (let i = 0; i < sections.length - 1; i++) {
      const a = sections[i].offsetTop + sections[i].offsetHeight * 0.5, b = sections[i + 1].offsetTop + sections[i + 1].offsetHeight * 0.5;
      if (mid < b) return [i, Math.min(1, Math.max(0, (mid - a) / (b - a)))];
    }
    return [sections.length - 1, 0];
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let off = home ? sideOf(sections[0]) : 1, hx = -1e4, hy = -1e4, ma = 0, dim = 1, lastPush = 0;
  const trail = Array.from({ length: 8 }, () => [-1e4, -1e4, 0]);
  const trailBuf = new Float32Array(24);
  const t0 = performance.now();
  gl.clearColor(0, 0, 0, 1);

  const frame = (now) => {
    const T = reduce ? 2 : (now - t0) / 1000;
    const [i, t] = progress();
    const narrow = innerWidth < 860;
    const nextEl = sections[i + 1] || sections[i];
    const target = narrow ? 0 : home ? sideOf(sections[i]) * (1 - t) + sideOf(nextEl) * t : 1;
    off += (target - off) * 0.08;
    const d = Math.min(devicePixelRatio || 1, 2);
    const active = now - lastMove < 2500 && mx >= 0;
    ma += ((active ? 1 : 0) - ma) * 0.08;
    if (active) {
      if (hx < -1e3) { hx = mx * d; hy = (innerHeight - my) * d; }
      hx += (mx * d - hx) * 0.14; hy += ((innerHeight - my) * d - hy) * 0.14;
    }
    if (now - lastPush > 45) { trail.pop(); trail.unshift([hx, hy, ma]); lastPush = now; }
    trail[0] = [hx, hy, ma];
    for (let k = 0; k < 8; k++) { trailBuf[k * 3] = trail[k][0]; trailBuf[k * 3 + 1] = trail[k][1]; trailBuf[k * 3 + 2] = trail[k][2] * (1 - k / 8) ** 1.6; }
    const dimT = home ? Number(sections[i]?.dataset.dim ?? 1) * (1 - t) + Number(nextEl?.dataset.dim ?? 1) * t : 0.35;
    dim += (dimT - dim) * 0.1;
    // always facing you, with a slow sway
    const yaw = Math.PI + 0.06 + 0.32 * Math.sin((T * 2 * Math.PI) / 13);
    // where the bust sits on screen, for the wandering static patch
    const bx = W * 0.5 * (1 + (off * 2.65) / 3.2 / (W / H)), by = H * (0.6 + 0.1 * Math.sin(T * 0.37));

    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, gw, gh);
    gl.enable(gl.DEPTH_TEST); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(pm);
    attr(pm, 'p', bp, 3, gl.SHORT); attr(pm, 'n', bn, 3, gl.BYTE);
    gl.uniformMatrix4fv(u(pm, 'V'), false, view(gw / gh));
    gl.uniform1f(u(pm, 'Y'), yaw); gl.uniform1f(u(pm, 'O'), off); gl.uniform1f(u(pm, 'K'), narrow ? 1.3 : 1.75);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bi);
    gl.drawElements(gl.TRIANGLES, B.ic, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.useProgram(pd);
    attr(pd, 'p', bq, 2, gl.FLOAT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u(pd, 'S'), 0);
    gl.uniform2f(u(pd, 'R'), W, H); gl.uniform2f(u(pd, 'G'), gw, gh); gl.uniform1f(u(pd, 'T'), T);
    gl.uniform1f(u(pd, 'C'), C); gl.uniform3fv(u(pd, 'Tr'), trailBuf); gl.uniform2f(u(pd, 'Ip'), bx, by);
    gl.uniform1f(u(pd, 'Rr'), H * 0.085); gl.uniform1f(u(pd, 'D'), dim);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
