/* The Earth, its magnetic field and the solar wind, in plain WebGL2.

   World frame: Earth radii, Sun at +x, magnetic north near +z.
   - Magnetopause: r = a sqrt(2 / (1 + cos t)), the Shue et al. (1997) shape with flaring 0.5.
     That surface is also exactly a Rankine half-body, so the wind around it has a closed form:
     v = U (-x + a^2 r / |r|^3). Every particle is integrated through that flow.
   - Field lines: a tilted dipole, r = L sin^2 t, squeezed inside that surface by day and
     drawn out into the tail by night.
   - Distances are compressed (the real nose sits near 10 Earth radii); the storm response is not
     to scale either. The numbers beside the scene come from js/atmosphere.js. */
(function () {
  'use strict';
  var host = document.getElementById('scene'), storm = window.NR && NR.storm;
  if (!host || !storm) return;
  var canvas = host.querySelector('canvas');
  var gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return; // the poster image behind the canvas stays visible
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hdr = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_float_linear');

  /* ---------- shaders ---------- */
  var HEAD = '#version 300 es\nprecision highp float;\n' +
    'uniform mat4 uVP;uniform vec3 uCam,uR,uU,uF;uniform vec2 uShift,uRes;uniform float uTan,uT,uK,uA,uPx;\n';
  var LIB =
    'vec4 proj(vec3 p){vec4 c=uVP*vec4(p,1.);c.xy+=uShift*c.w;return c;}\n' +
    // 0 when the globe hides the point
    'float seen(vec3 p){vec3 d=p-uCam;float L=length(d);d/=L;float t=-dot(uCam,d);if(t>L)return 1.;' +
    'return smoothstep(.985,1.012,sqrt(max(0.,dot(uCam,uCam)-t*t)));}\n' +
    'vec4 ribbon(vec4 a,vec4 b,vec2 c,float w){vec2 d=(b.xy/b.w-a.xy/a.w)*uRes;d=length(d)>1e-4?normalize(d):vec2(1,0);' +
    'vec4 p=mix(a,b,c.x);p.xy+=vec2(-d.y,d.x)*c.y*w/uRes*p.w;return p;}\n' +
    'float h11(float n){return fract(sin(n*127.1)*43758.5453);}\n' +
    'float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h11(i),h11(i+1.),f);}\n';
  var FRAG = HEAD + 'out vec4 o;\n';

  var SRC = {
    stars: [HEAD + 'layout(location=0)in vec4 aP;out float vB;' + LIB +
      'void main(){gl_Position=proj(uCam+aP.xyz*400.);vB=fract(aP.w*7.)*.85+.15;vB*=vB;' +
      'vB*=.8+.2*sin(uT*(.4+aP.w)+aP.w*90.);gl_PointSize=(1.1+1.7*vB)*uPx;}',
      FRAG + 'in float vB;void main(){float d=length(gl_PointCoord-.5)*2.;o=vec4(vec3(.75,.85,1.)*vB*smoothstep(1.,.2,d)*.9,0.);}'],

    earth: [HEAD + 'layout(location=0)in vec2 aC;out vec2 vN;' + LIB +
      'void main(){vec4 c=proj(vec3(0));vec2 k=vec2(uRes.y/uRes.x,1.)*(2.3/(length(uCam)*uTan));' +
      'gl_Position=vec4(c.xy/c.w+aC*k,0.,1.);vN=gl_Position.xy-uShift;}',
      FRAG + 'in vec2 vN;uniform sampler2D uDay,uNight;uniform mat3 uGeo;uniform float uTex;' +
      'void main(){vec3 rd=normalize(uF+uR*vN.x*uTan*uRes.x/uRes.y+uU*vN.y*uTan);' +
      'float b=dot(uCam,rd),c=dot(uCam,uCam)-b*b,d=sqrt(max(c,0.)),px=fwidth(d);' +
      'float cover=smoothstep(1.+px,1.-px,d);vec3 col=vec3(0);' +
      // globe
      'vec3 n=normalize(uCam+rd*(-b-sqrt(max(0.,1.-c))));vec3 g=uGeo*n;' +
      'vec2 uv=vec2(atan(g.y,g.x)/6.2831853+.5,.5-asin(clamp(g.z,-1.,1.))/3.14159265);' +
      'vec2 dx=dFdx(uv),dy=dFdy(uv);dx.x-=round(dx.x);dy.x-=round(dy.x);' +
      'float mu=n.x,lit=smoothstep(-.06,.5,mu),fr=pow(1.-max(0.,dot(n,-rd)),3.);' +
      'vec3 day=pow(textureGrad(uDay,uv,dx,dy).rgb,vec3(1.9));float city=textureGrad(uNight,uv,dx,dy).r;' +
      'vec3 warm=mix(vec3(1.,.5,.26),vec3(1),smoothstep(0.,.42,mu));' +
      'vec3 surf=day*lit*1.25*warm*uTex+vec3(.006,.013,.03)*(1.-lit);' +
      'surf+=vec3(1.,.66,.32)*pow(city,1.25)*1.7*smoothstep(.06,-.16,mu)*uTex;' +
      'surf+=vec3(.12,.36,1.)*fr*(.06+.7*smoothstep(-.25,.6,mu));' +
      'surf+=mix(vec3(.05,.2,.3),vec3(.9,.32,.14),uK)*fr*(.12+.5*uK);col+=surf*cover;' +
      // blue scattering, then the thermosphere, which swells and glows as the storm heats it
      'vec3 q=normalize(uCam-rd*b);float day2=smoothstep(-.35,.55,q.x),h=max(0.,d-1.);' +
      'vec3 air=vec3(.22,.5,1.)*exp(-h/.022)*(.06+1.1*day2);' +
      'float H=mix(.055,.125,uK);air+=mix(vec3(.1,.34,.5),vec3(1.,.36,.15),smoothstep(.15,.95,uK))*exp(-h/H)*(.12+.5*uK)*(.4+.6*day2);' +
      'col+=air*(1.-cover)*smoothstep(2.1,1.5,d);o=vec4(col,cover);}'],

    shell: [HEAD + 'layout(location=0)in vec2 aC;uniform float uScale;out vec3 vP,vN;out float vS;' + LIB +
      'vec3 at(float t,float f){float r=uA*uScale*sqrt(2./(1.+cos(t)));float s=sin(t);return vec3(r*cos(t),r*s*cos(f),r*s*sin(f));}' +
      'void main(){float t=aC.x*2.72+.001,f=aC.y*6.2831853;vec3 p=at(t,f);' +
      'vN=normalize(cross(at(t+.01,f)-p,at(t,f+.01)-p));vP=p;vS=aC.x;gl_Position=proj(p);}',
      FRAG + 'in vec3 vP,vN;in float vS;uniform float uScale,uGain;' + LIB +
      'void main(){vec3 v=normalize(vP-uCam);float g=1.-abs(dot(normalize(vN),v)),f=pow(g,3.2)*smoothstep(1.,.8,g);' +
      'float nose=smoothstep(.55,.0,vS),fade=smoothstep(.92,.25,vS);' +
      'float w=.75+.25*sin(length(vP.yz)*9.-uT*(2.+5.*uK)+3.*n1(atan(vP.z,vP.y)*3.));' +
      'vec3 c=mix(vec3(.2,.5,1.),vec3(1.,.42,.2),uK*nose*.85);' +
      'o=vec4(c*(f*.26*fade+nose*uK*.018)*mix(1.,w,.25+.6*uK)*(1.+.7*uK)*uGain*seen(vP),0.);}'],

    field: [HEAD + 'layout(location=0)in vec2 aC;layout(location=1)in vec3 aL;uniform mat3 uTilt;' +
      'out float vE,vA,vS;out vec3 vP;flat out vec2 vI;' + LIB +
      'vec3 line(float t){float s0=1./sqrt(aL.x),c0=asin(s0),th=mix(c0,3.14159265-c0,t),s=sin(th),r=aL.x*s*s;' +
      'vec3 p=uTilt*vec3(r*s*cos(aL.y),r*s*sin(aL.y),r*cos(th));float m=length(p);' +
      'float R=uA*.965*sqrt(2./(1.+max(p.x/m,-.985)));p*=1./pow(1.+pow(m/R,6.),1./6.);' +
      'float k=max(0.,-p.x-1.);p.x-=k*k*.16*(1.+.5*uK);return p;}' +
      'void main(){float n=' + 'float(SEG),i=float(gl_InstanceID%SEG);float t0=i/n,t1=(i+1.)/n;' +
      'vec3 a=line(t0),b=line(t1);vP=mix(a,b,aC.x);vS=mix(t0,t1,aC.x);vE=aC.y;vI=vec2(aL.x,aL.z);' +
      'vA=exp(-max(0.,length(vP)-3.)*.17);gl_Position=ribbon(proj(a),proj(b),aC,(1.7+uK*.8)*uPx);}',
      FRAG + 'in float vE,vA,vS;in vec3 vP;flat in vec2 vI;' + LIB +
      'void main(){float e=smoothstep(1.,.25,abs(vE)),open=smoothstep(3.,12.,vI.x);' +
      // light runs from the equator down to both poles
      'float s=abs(vS-.5)*2.,p=fract(s*.9-uT*(.09+.3*uK)+vI.y);p=smoothstep(.82,1.,p)*smoothstep(1.,.985,p);' +
      'vec3 c=mix(vec3(.16,.62,1.),vec3(.42,.4,1.),open);c=mix(c,vec3(1.,.38,.12),uK*uK*(.25+.6*open));' +
      'o=vec4(c*e*vA*(.13+.05*uK+p*(.5+.75*uK))*seen(vP),0.);}'],

    aurora: [HEAD + 'layout(location=0)in vec2 aC;uniform mat3 uTilt;uniform float uHemi,uLay;out float vH,vF;out vec3 vP;' + LIB +
      'void main(){float f=aC.x*6.2831853,c=radians(23.5+18.4*uK+uLay*2.1-3.4*cos(f));' +
      'c+=.035*sin(f*5.+uT*.35+uLay*4.)*(.5+uK)+.022*sin(f*13.-uT*.6+uLay)*(.4+uK);' +
      'float r=1.012+aC.y*(.055+.13*uK)*(.7+.6*n1(f*4.+uT*.3+uLay*9.));' +
      'vec3 p=uTilt*vec3(r*sin(c)*cos(f),r*sin(c)*sin(f),r*cos(c)*uHemi);vP=p;vH=aC.y;vF=f;gl_Position=proj(p);}',
      FRAG + 'in float vH,vF;in vec3 vP;uniform float uLay,uHemi;' + LIB +
      'void main(){float ray=.35+.65*n1(vF*46.+uT*1.1+uLay*17.)*n1(vF*17.-uT*.5+uHemi)*1.8;' +
      'float a=smoothstep(0.,.07,vH)*pow(1.-vH,1.6)*ray*(.35+.65*smoothstep(.35,-.35,vP.x));' +
      'vec3 c=mix(vec3(.12,1.,.5),vec3(.85,.2,.72),smoothstep(.22,.95,vH+.18*uK));' +
      'o=vec4(c*a*(.3+.62*uK)*seen(vP),0.);}'],

    wind: [HEAD + 'layout(location=0)in vec2 aC;layout(location=1)in vec4 aP;layout(location=2)in vec4 aV;' +
      'out float vX,vE,vO;out vec3 vP;flat out float vH;' + LIB +
      'void main(){vec3 a=aP.xyz-aV.xyz,b=aP.xyz;vP=mix(a,b,aC.x);vX=aC.x;vE=aC.y;vH=aV.w;vO=aP.w;' +
      'gl_Position=ribbon(proj(a),proj(b),aC,(1.5+aV.w)*uPx);}',
      FRAG + 'in float vX,vE,vO;in vec3 vP;flat in float vH;' + LIB +
      'void main(){vec3 c=mix(vec3(.42,.68,1.),vec3(1.,.5,.2),vH);' +
      'o=vec4(c*vX*vX*smoothstep(1.,.2,abs(vE))*vO*seen(vP),0.);}'],

    sat: [HEAD + 'layout(location=0)in vec2 aC;uniform vec3 uO1,uO2;uniform float uW,uOr;out float vX,vE;out vec3 vP;' + LIB +
      'vec3 at(float a){return (uO1*cos(a)+uO2*sin(a))*uOr;}' +
      'void main(){float i=float(gl_InstanceID),d=4.6/120.;vec3 a=at(uW-(i+1.)*d),b=at(uW-i*d);vP=mix(a,b,aC.x);' +
      'vX=1.-(i+1.-aC.x)/120.;vE=aC.y;gl_Position=ribbon(proj(a),proj(b),aC,(1.6+uK*1.6*vX)*uPx);}',
      FRAG + 'in float vX,vE;in vec3 vP;' + LIB +
      'void main(){vec3 c=mix(vec3(.75,.88,1.),vec3(1.,.5,.18),smoothstep(.2,.8,uK));' +
      'o=vec4(c*vX*vX*(.7+uK*1.5)*smoothstep(1.,.2,abs(vE))*seen(vP),0.);}'],

    dot: [HEAD + 'layout(location=0)in vec2 aC;uniform vec3 uP;out vec2 vC;' + LIB +
      'void main(){vec4 c=proj(uP);c.xy+=aC*(11.+7.*uK)*uPx/uRes*2.*c.w;vC=aC;gl_Position=c;}',
      FRAG + 'in vec2 vC;uniform vec3 uP;' + LIB +
      'void main(){float d=length(vC);vec3 g=mix(vec3(.5,.75,1.),vec3(1.,.45,.15),smoothstep(.2,.8,uK));' +
      'o=vec4((vec3(1.4)*smoothstep(.3,.2,d)+g*pow(max(0.,1.-d),2.6)*(.5+uK))*seen(uP),0.);}'],

    down: [HEAD + 'layout(location=0)in vec2 aC;out vec2 v;void main(){v=aC*.5+.5;gl_Position=vec4(aC,0.,1.);}',
      FRAG + 'in vec2 v;uniform sampler2D uS;uniform float uFirst;' +
      'void main(){vec2 p=.5/vec2(textureSize(uS,0));vec3 c=texture(uS,v).rgb*4.;' +
      'c+=texture(uS,v+p*vec2(2,2)).rgb+texture(uS,v+p*vec2(-2,2)).rgb+texture(uS,v+p*vec2(2,-2)).rgb+texture(uS,v+p*vec2(-2,-2)).rgb;' +
      'c/=8.;if(uFirst>.5)c=min(c,vec3(6.))*smoothstep(.12,.9,max(c.r,max(c.g,c.b)));o=vec4(c,1.);}'],

    up: [HEAD + 'layout(location=0)in vec2 aC;out vec2 v;void main(){v=aC*.5+.5;gl_Position=vec4(aC,0.,1.);}',
      FRAG + 'in vec2 v;uniform sampler2D uS;void main(){vec2 p=1./vec2(textureSize(uS,0));vec3 c=vec3(0);' +
      'c+=texture(uS,v+p*vec2(-1,0)).rgb+texture(uS,v+p*vec2(1,0)).rgb+texture(uS,v+p*vec2(0,1)).rgb+texture(uS,v+p*vec2(0,-1)).rgb;' +
      'c*=2.;c+=texture(uS,v+p).rgb+texture(uS,v-p).rgb+texture(uS,v+p*vec2(-1,1)).rgb+texture(uS,v+p*vec2(1,-1)).rgb;o=vec4(c/12.*.85,0.);}'],

    out: [HEAD + 'layout(location=0)in vec2 aC;out vec2 v;void main(){v=aC*.5+.5;gl_Position=vec4(aC,0.,1.);}',
      FRAG + 'in vec2 v;uniform sampler2D uS,uB;uniform vec3 uBg;uniform vec4 uDim;uniform float uFoot;' +
      'void main(){vec3 c=texture(uS,v).rgb+texture(uB,v).rgb*.5;' +
      // quieter where the text sits: uDim = centre x, centre y, reach, strength
      'float q=smoothstep(uDim.z,uDim.z*.35,length((v-uDim.xy)*vec2(1.,.8)))*uDim.w;c*=1.-q;' +
      'c=1.-exp(-c*1.2);c=pow(c,vec3(.4545*1.22));c=uBg+c*(1.-uBg);' +
      'c=mix(uBg,c,smoothstep(.1,uFoot,v.y)*.94+.06);c=mix(c,uBg,smoothstep(.88,1.,v.y)*.55);' +
      'c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;o=vec4(c,1.);}']
  };

  var SEG = 72, prog = {};
  function build(name) {
    var p = gl.createProgram();
    SRC[name].forEach(function (src, i) {
      var s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(s, src.replace(/SEG/g, SEG)); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(name + ': ' + gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(name + ': ' + gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p: p, u: u };
  }

  /* ---------- geometry ---------- */
  function vao(list) { // [data, size, divisor, usage]
    var v = gl.createVertexArray(), bufs = [];
    gl.bindVertexArray(v);
    list.forEach(function (a, i) {
      var b = gl.createBuffer(); bufs.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, a[0], a[3] || gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, a[1], gl.FLOAT, false, 0, 0);
      if (a[2]) gl.vertexAttribDivisor(i, a[2]);
    });
    gl.bindVertexArray(null);
    return { v: v, b: bufs };
  }
  function grid(nx, ny) {
    var a = [];
    for (var i = 0; i < nx; i++) for (var j = 0; j < ny; j++) {
      var x0 = i / nx, x1 = (i + 1) / nx, y0 = j / ny, y1 = (j + 1) / ny;
      a.push(x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1);
    }
    return new Float32Array(a);
  }
  var small = Math.min(screen.width, screen.height) < 600;
  var N = small ? 1700 : 4200, HOT = 0.5; // half of the particles exist only inside the ejecta
  var pos = new Float32Array(N * 4), vel = new Float32Array(N * 4), seed = new Float32Array(N);
  var strip = new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  var geo = {}, NL = 0, shellN = 0, auroraN = 0, NS = small ? 700 : 1500, tex = {}, texReady = 0;

  function setup() {
    for (var k in SRC) prog[k] = build(k);
    var stars = new Float32Array(NS * 4);
    for (var i = 0; i < NS; i++) {
      var z = Math.random() * 2 - 1, f = Math.random() * 6.2832, s = Math.sqrt(1 - z * z);
      stars.set([s * Math.cos(f), s * Math.sin(f), z, Math.random()], i * 4);
    }
    geo.stars = vao([[stars, 4]]);
    geo.quad = vao([[quad, 2]]);
    geo.strip = vao([[strip, 2]]);
    var sh = grid(48, 72), au = grid(220, 1);
    shellN = sh.length / 2; auroraN = au.length / 2;
    geo.shell = vao([[sh, 2]]); geo.aurora = vao([[au, 2]]);
    var lines = [];
    [[1.55, 10], [2.2, 12], [3.2, 14], [5, 14], [9, 16], [22, 18]].forEach(function (L, j) {
      for (var i = 0; i < L[1]; i++) lines.push([L[0], (i + (j % 2) * 0.5) / L[1] * 6.2831853, Math.random()]);
    });
    NL = lines.length;
    var inst = new Float32Array(NL * SEG * 3);
    lines.forEach(function (l, i) { for (var s = 0; s < SEG; s++) inst.set(l, (i * SEG + s) * 3); });
    geo.field = vao([[strip, 2], [inst, 3, 1]]);
    geo.wind = vao([[strip, 2], [pos, 4, 1, gl.DYNAMIC_DRAW], [vel, 4, 1, gl.DYNAMIC_DRAW]]);
    texReady = 0;
    ['day', 'night'].forEach(function (n) {
      var t = tex[n] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      var im = new Image();
      im.onload = function () {
        if (gl.isContextLost()) return;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        var ext = gl.getExtension('EXT_texture_filter_anisotropic');
        if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
        texReady++;
        if (reduce) draw(0);
      };
      im.src = 'assets/earth/' + n + '.webp';
    });
    fbos = [];
  }

  /* ---------- render targets ---------- */
  var fbos = [], w = 0, h = 0, cssW = 0, cssH = 0, scale = 1, broken = false;
  function target(tw, th) {
    var t = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tw, th, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (p) { gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR); });
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (p) { gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t: t, f: f, w: tw, h: th };
  }
  function targets() {
    var ok = true;
    fbos = [];
    for (var i = 0; i <= 5; i++) {
      fbos.push(target(Math.max(2, w >> i), Math.max(2, h >> i)));
      ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }
    return ok;
  }
  function resize() {
    cssW = host.clientWidth; cssH = host.clientHeight;
    var d = Math.min(window.devicePixelRatio || 1, 2) * scale;
    d = Math.min(d, Math.sqrt(4.2e6 / Math.max(1, cssW * cssH)));
    // browsers with fingerprint protection allow only small textures (2048 px in Firefox and Zen)
    var dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) || [4096, 4096];
    var most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 2048, dims[0], dims[1]);
    d = Math.min(d, most / Math.max(1, cssW, cssH));
    var nw = Math.max(2, Math.floor(cssW * d)), nh = Math.max(2, Math.floor(cssH * d));
    if (nw === w && nh === h && fbos.length) return;
    w = canvas.width = nw; h = canvas.height = nh;
    fbos.forEach(function (f) { gl.deleteFramebuffer(f.f); gl.deleteTexture(f.t); });
    broken = !targets();
    if (broken && hdr) { hdr = false; broken = !targets(); }
    if (broken) host.classList.remove('ready'); // the still image shows instead
    layout();
  }

  /* ---------- camera ---------- */
  var HOME = { yaw: -1.93, pitch: 0.27 };
  var yaw = HOME.yaw, pitch = HOME.pitch, vy = 0, vp = 0, held = false, idle = 0;
  var TAN = Math.tan(0.29), shift = [0, 0], dist = 12, dim = [0, 0, 1, 0], foot = 0.3;
  var panel = document.querySelector('.panel');
  function layout() {
    var wide = cssW > 860, R; // R: radius of the globe on screen, in CSS pixels
    if (wide) { R = Math.min(cssW * 0.088, cssH * 0.155); shift = [0.3, 0.16]; dim = [0.14, 0.5, 0.66, 0.93]; }
    else { R = Math.min(cssW * 0.17, 92); shift = [0.1, 1 - 2 * Math.min(0.5, (92 + R * 2.1) / cssH)]; dim = [0.4, 0.22, 0.75, 0.93]; }
    // everything behind the controls fades out
    foot = panel ? Math.min(0.8, (host.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 70) / cssH) : 0.2;
    dist = cssH / 2 / TAN / R;
  }
  var cam = [0, 0, 0], R3 = [1, 0, 0], U3 = [0, 0, 1], F3 = [0, 1, 0], VP = new Float32Array(16);
  function view() {
    var cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
    cam = [dist * cp * cy, dist * cp * sy, dist * sp];
    F3 = [-cp * cy, -cp * sy, -sp]; R3 = [-sy, cy, 0]; U3 = [-sp * cy, -sp * sy, cp];
    var a = w / h, n = 0.1, f = 900, sx = 1 / (TAN * a), s = 1 / TAN, A = (f + n) / (f - n), B = -2 * f * n / (f - n);
    function dot(v) { return -(v[0] * cam[0] + v[1] * cam[1] + v[2] * cam[2]); }
    var tr = dot(R3), tu = dot(U3), tf = dot(F3);
    for (var i = 0; i < 3; i++) { VP[i * 4] = R3[i] * sx; VP[i * 4 + 1] = U3[i] * s; VP[i * 4 + 2] = F3[i] * A; VP[i * 4 + 3] = F3[i]; }
    VP[12] = tr * sx; VP[13] = tu * s; VP[14] = tf * A + B; VP[15] = tf;
  }

  /* ---------- solar wind ---------- */
  var X0 = 11, X1 = -13;
  function spawn(i, anywhere) {
    var b = Math.sqrt(Math.random()) * 7.5, f = Math.random() * 6.2832, j = i * 4;
    pos[j] = anywhere ? X1 + Math.random() * (X0 - X1) : X0 + Math.random() * 1.5;
    pos[j + 1] = b * Math.cos(f); pos[j + 2] = b * Math.sin(f);
  }
  for (var i0 = 0; i0 < N; i0++) { seed[i0] = Math.random(); spawn(i0, true); }
  function wind(dt, a) {
    var a2 = a * a, front = storm.front, rear = storm.rear, live = storm.active;
    for (var i = 0; i < N; i++) {
      var j = i * 4, x = pos[j], y = pos[j + 1], z = pos[j + 2], r2 = x * x + y * y + z * z, r = Math.sqrt(r2) + 1e-6;
      var cloud = live && x > front && x < rear, U = cloud ? 5.2 : 2.1, g = a2 / (r2 * r);
      var vx = U * (-1 + x * g), vyy = U * y * g, vz = U * z * g;
      x += vx * dt; y += vyy * dt; z += vz * dt;
      r = Math.sqrt(x * x + y * y + z * z) + 1e-6;
      var R = a * Math.sqrt(2 / (1 + Math.max(x / r, -0.995)));
      if (r < R) { var q = R / r; x *= q; y *= q; z *= q; r = R; } // the boundary moved outwards past it
      if (x < X1 || y * y + z * z > 160) { spawn(i, false); vel[j] = vel[j + 1] = vel[j + 2] = 0; pos[j + 3] = 0; continue; }
      pos[j] = x; pos[j + 1] = y; pos[j + 2] = z;
      // shocked plasma just outside the boundary is hotter and brighter
      var sheath = Math.max(0, 1 - (r / R - 1) / 0.34) * (x > -4 ? 1 : Math.max(0, 1 + (x + 4) / 4));
      var on = seed[i] > HOT ? 1 : cloud ? 1 : 0, edge = Math.min(1, (X0 - x) / 2.5, (x - X1) / 6);
      pos[j + 3] = Math.max(0, edge) * on * (0.2 + 0.5 * seed[i] * seed[i] + sheath * 0.55 + (cloud ? 0.35 : 0));
      var k = cloud ? 0.085 : 0.12;
      vel[j] = vx * k; vel[j + 1] = vyy * k; vel[j + 2] = vz * k;
      vel[j + 3] = Math.min(1, (cloud ? 0.85 : 0) + sheath * (cloud ? 0.3 : 0.28));
    }
  }

  /* ---------- frame ---------- */
  var T = 0, nose = 3.1, k = storm.kp / 9, orbit = 0.6, label = host.querySelector('.sat-label');
  var TILT = 0.19, ct = Math.cos(TILT), sn = Math.sin(TILT);
  var tilt = new Float32Array([ct, 0, -sn, 0, 1, 0, sn, 0, ct]); // dipole leans towards the Sun
  var O1 = [0.36, -0.93, 0.05], O2 = [0.06, 0.08, 0.995], ORB = 1.34;
  function use(name) {
    var p = prog[name], u = p.u;
    gl.useProgram(p.p);
    if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, VP);
    if (u.uCam) gl.uniform3fv(u.uCam, cam);
    if (u.uR) { gl.uniform3fv(u.uR, R3); gl.uniform3fv(u.uU, U3); gl.uniform3fv(u.uF, F3); }
    if (u.uShift) gl.uniform2fv(u.uShift, shift);
    if (u.uRes) gl.uniform2f(u.uRes, w, h);
    if (u.uTan) gl.uniform1f(u.uTan, TAN);
    if (u.uT) gl.uniform1f(u.uT, T);
    if (u.uK) gl.uniform1f(u.uK, k);
    if (u.uA) gl.uniform1f(u.uA, nose);
    if (u.uPx) gl.uniform1f(u.uPx, w / cssW);
    if (u.uTilt) gl.uniformMatrix3fv(u.uTilt, false, tilt);
    return u;
  }
  function bindTex(unit, t, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); }
  function pass(name, dst, src) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null);
    gl.viewport(0, 0, dst ? dst.w : w, dst ? dst.h : h);
    var u = use(name);
    bindTex(0, src.t, u.uS);
    return u;
  }
  function draw(dt) {
    if (!fbos.length || broken || gl.isContextLost()) return;
    T += dt;
    var want = storm.kp / 9;
    k += (want - k) * (dt ? 1 - Math.exp(-dt * 6) : 1);
    nose += ((3.25 - 1.25 * k) - nose) * (dt ? 1 - Math.exp(-dt * 5) : 1);
    if (!held) {
      yaw += vy; pitch += vp; vy *= Math.exp(-dt * 3.2); vp *= Math.exp(-dt * 3.2);
      idle += dt; if (idle > 1.5) yaw += Math.sin(T * 0.12) * 0.00028 * (dt * 60);
    }
    pitch = Math.max(-1.25, Math.min(1.25, pitch));
    orbit += dt * 0.62;
    view();
    if (dt) wind(dt, nose * 1.02);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[0].f);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    use('stars'); gl.bindVertexArray(geo.stars.v); gl.drawArrays(gl.POINTS, 0, NS);

    var u = use('earth'), a = T * 0.035 - 0.95, ca = Math.cos(a), sa = Math.sin(a), e = 0.3, ce = Math.cos(e), se = Math.sin(e);
    // world to geographic: undo the axial lean (about y), then the spin
    gl.uniformMatrix3fv(u.uGeo, false, new Float32Array([ca * ce, -sa * ce, se, sa, ca, 0, -ca * se, sa * se, ce]));
    gl.uniform1f(u.uTex, texReady > 1 ? 1 : 0);
    bindTex(0, tex.day, u.uDay); bindTex(1, tex.night, u.uNight);
    gl.bindVertexArray(geo.quad.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    u = use('shell'); gl.bindVertexArray(geo.shell.v);
    gl.uniform1f(u.uScale, 1); gl.uniform1f(u.uGain, 1); gl.drawArrays(gl.TRIANGLES, 0, shellN);
    gl.uniform1f(u.uScale, 1.34); gl.uniform1f(u.uGain, 0.22); gl.drawArrays(gl.TRIANGLES, 0, shellN);

    use('field'); gl.bindVertexArray(geo.field.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NL * SEG);

    u = use('aurora'); gl.bindVertexArray(geo.aurora.v);
    for (var hs = -1; hs <= 1; hs += 2) for (var l = 0; l < 3; l++) {
      gl.uniform1f(u.uHemi, hs); gl.uniform1f(u.uLay, l - 1); gl.drawArrays(gl.TRIANGLES, 0, auroraN);
    }

    use('wind'); gl.bindVertexArray(geo.wind.v);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.wind.b[1]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.wind.b[2]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, vel);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);

    u = use('sat'); gl.uniform3fv(u.uO1, O1); gl.uniform3fv(u.uO2, O2); gl.uniform1f(u.uW, orbit); gl.uniform1f(u.uOr, ORB);
    gl.bindVertexArray(geo.strip.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 120);
    var co = Math.cos(orbit) * ORB, so = Math.sin(orbit) * ORB;
    var sp = [O1[0] * co + O2[0] * so, O1[1] * co + O2[1] * so, O1[2] * co + O2[2] * so];
    u = use('dot'); gl.uniform3fv(u.uP, sp); gl.bindVertexArray(geo.quad.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    place(sp);

    gl.disable(gl.BLEND);
    for (var i = 1; i < fbos.length; i++) {
      u = pass('down', fbos[i], fbos[i - 1]); gl.uniform1f(u.uFirst, i === 1 ? 1 : 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (i = fbos.length - 1; i > 1; i--) { pass('up', fbos[i - 1], fbos[i]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.disable(gl.BLEND);
    u = pass('out', null, fbos[0]); bindTex(1, fbos[1].t, u.uB);
    gl.uniform3f(u.uBg, 0.024, 0.031, 0.055); gl.uniform4fv(u.uDim, dim); gl.uniform1f(u.uFoot, foot);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (texReady > 1 && !host.classList.contains('ready')) host.classList.add('ready');
  }
  function place(p) {
    if (!label) return;
    var cw = VP[3] * p[0] + VP[7] * p[1] + VP[11] * p[2] + VP[15];
    var x = (VP[0] * p[0] + VP[4] * p[1] + VP[8] * p[2] + VP[12]) / cw + shift[0];
    var y = (VP[1] * p[0] + VP[5] * p[1] + VP[9] * p[2] + VP[13]) / cw + shift[1];
    var d = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]], L = Math.hypot(d[0], d[1], d[2]);
    var t = -(cam[0] * d[0] + cam[1] * d[1] + cam[2] * d[2]) / L;
    var hid = t < L && Math.sqrt(Math.max(0, dist * dist - t * t)) < 1.03;
    label.style.opacity = hid ? 0 : 1;
    label.style.transform = 'translate(' + ((x * 0.5 + 0.5) * cssW + 14).toFixed(1) + 'px,' + ((0.5 - y * 0.5) * cssH - 9).toFixed(1) + 'px)';
  }

  /* ---------- run only while visible, and drop resolution if the machine is struggling ---------- */
  var raf = 0, last = 0, onScreen = true, slow = 0, fast = 0;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    var ms = last ? now - last : 16; last = now;
    if (ms < 250) {
      if (ms > 26) { slow++; } else { fast++; }
      if (slow + fast > 90) { if (slow > 45 && scale > 0.5) { scale *= 0.8; resize(); } slow = fast = 0; }
    }
    draw(Math.min(ms / 1000, 0.05));
  }
  function run() {
    var go = onScreen && !document.hidden && !reduce;
    if (go && !raf) { last = 0; raf = requestAnimationFrame(loop); }
    if (!go && raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  /* ---------- drag to turn; vertical swipes still scroll the page ---------- */
  var px = 0, py = 0;
  canvas.addEventListener('pointerdown', function (e) {
    held = true; px = e.clientX; py = e.clientY; vy = vp = 0; canvas.setPointerCapture(e.pointerId); host.classList.add('held');
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!held) return;
    vy = -(e.clientX - px) * 0.0052; vp = e.pointerType === 'touch' ? 0 : (e.clientY - py) * 0.0042;
    yaw += vy; pitch += vp; px = e.clientX; py = e.clientY; idle = 0;
    if (reduce) { vy = vp = 0; draw(0); }
  });
  ['pointerup', 'pointercancel'].forEach(function (n) {
    canvas.addEventListener(n, function () { held = false; idle = 0; host.classList.remove('held'); });
  });
  canvas.addEventListener('keydown', function (e) {
    var d = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
    if (!d) return;
    e.preventDefault(); idle = 0;
    if (reduce) { yaw += d[0] * 4; pitch += d[1] * 4; draw(0); } else { vy = d[0]; vp = d[1]; }
  });

  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); host.classList.remove('ready'); });
  canvas.addEventListener('webglcontextrestored', function () { setup(); resize(); });

  try { setup(); } catch (err) { console.error(err); return; }
  resize();
  for (var s = 0; s < 40; s++) wind(0.05, nose);
  new ResizeObserver(function () { resize(); if (reduce) draw(0); }).observe(host);
  new IntersectionObserver(function (e) { onScreen = e[0].isIntersecting; run(); }).observe(host);
  document.addEventListener('visibilitychange', run);
  if (reduce) { draw(0); storm.on(function () { for (var s = 0; s < 6; s++) wind(0.05, nose); draw(0); }); }
  run();
  NR.scene = { look: function (a, b) { yaw = a; pitch = b; vy = vp = 0; }, home: HOME };
})();
