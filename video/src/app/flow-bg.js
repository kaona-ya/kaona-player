// Le fond animé (Réglages, Apparence, Affiche vivante : « Fond animé ») : un dégradé fluide aux couleurs
// du programme, qui tourbillonne et se déforme lentement. Rien de l'image n'y reste, seulement ses
// couleurs (la palette que themes.js lit sur l'affiche).
//
// Dessiné par la carte graphique (WebGL) : quatre taches de couleur dont l'espace est tordu (tourbillon
// au centre, ondulations), mêlées sans bord. Un grain d'un demi-niveau de couleur, différent à chaque
// image, casse les paliers des dégradés sombres (banding) sans se voir. Sur la box, la toile est dessinée
// à mi-définition puis agrandie : un dégradé n'a pas de détail à perdre, et la carte graphique respire.
// Sans WebGL : des dégradés CSS fixes, aux mêmes couleurs.

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}`;

const FRAG = `precision mediump float;
uniform vec2 res;
uniform float t;
uniform float shade;
uniform vec3 c0;
uniform vec3 c1;
uniform vec3 c2;
uniform vec3 c3;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){
  vec2 uv=gl_FragCoord.xy/res;
  vec2 p=uv*2.0-1.0;
  p.x*=res.x/res.y;
  float r=length(p);
  float ang=atan(p.y,p.x)+(0.9*sin(t*0.05)+0.5)*exp(-r*0.9);
  p=r*vec2(cos(ang),sin(ang));
  p+=0.42*vec2(sin(p.y*1.4+t*0.09),cos(p.x*1.2-t*0.07));
  p+=0.28*vec2(sin(p.y*2.3-t*0.06+1.7),cos(p.x*2.1+t*0.08+2.9));
  vec2 b0=vec2(sin(t*0.031)*1.1,cos(t*0.027)*0.7);
  vec2 b1=vec2(cos(t*0.023+2.0)*1.2,sin(t*0.035+1.0)*0.8);
  vec2 b2=vec2(sin(t*0.019+4.0)*1.0,cos(t*0.029+3.0)*0.9);
  vec2 b3=vec2(cos(t*0.026+5.0)*1.3,sin(t*0.021+0.5)*0.6);
  float w0=1.0/pow(dot(p-b0,p-b0)+0.45,2.0);
  float w1=1.0/pow(dot(p-b1,p-b1)+0.45,2.0);
  float w2=1.0/pow(dot(p-b2,p-b2)+0.45,2.0);
  float w3=1.0/pow(dot(p-b3,p-b3)+0.45,2.0);
  vec3 col=(c0*w0+c1*w1+c2*w2+c3*w3)/(w0+w1+w2+w3);
  col*=shade*(1.0-0.28*smoothstep(0.6,1.8,length(uv*2.0-1.0)));
  col+=(hash(gl_FragCoord.xy+fract(t*7.13)*97.0)-0.5)*(1.6/255.0);
  gl_FragColor=vec4(col,1.0);
}`;

const toVec = ([r, g, b]) => [r / 255, g / 255, b / 255];
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

export function createFlowBackground({ host = null, reducedMotion = false, lowPower = false } = {}) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.className = 'living-flow';
    canvas.setAttribute('aria-hidden', 'true');
    const parent = host || document.getElementById('kaona') || document.body;
    if (parent?.prepend) parent.prepend(canvas);

    const scale = lowPower ? 0.5 : 0.75;
    const fps = lowPower ? 24 : 30;
    let gl = null;
    let prog = null;
    const u = {};
    try {
        gl = canvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
    } catch {
        gl = null;
    }
    if (gl) {
        const sh = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
        };
        const vs = sh(gl.VERTEX_SHADER, VERT);
        const fs = sh(gl.FRAGMENT_SHADER, FRAG);
        if (vs && fs) {
            prog = gl.createProgram();
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) prog = null;
        }
        if (prog) {
            gl.useProgram(prog);
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, 'a');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            for (const n of ['res', 't', 'shade', 'c0', 'c1', 'c2', 'c3']) u[n] = gl.getUniformLocation(prog, n);
        } else {
            gl = null;
        }
    }
    if (!gl) canvas.classList.add('is-css');

    // Les couleurs : celles affichées glissent vers celles du nouveau programme (en ~1,5 s).
    let cur = [toVec([60, 50, 110]), toVec([120, 60, 120]), toVec([40, 80, 130]), toVec([16, 14, 26])];
    let target = cur.map((c) => [...c]);
    let shade = 0.62;
    let on = false;
    let raf = 0;
    let last = 0;
    const t0 = performance.now();

    function size() {
        const w = Math.max(16, Math.round(window.innerWidth * scale));
        const h = Math.max(9, Math.round(window.innerHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
            gl?.viewport(0, 0, w, h);
        }
    }

    function css() {
        const c = (v, a) => `rgba(${v.map((x) => Math.round(x * 255 * shade)).join(',')},${a})`;
        canvas.style.background =
            `radial-gradient(120% 90% at 18% 22%, ${c(cur[0], 1)}, transparent 62%),` +
            `radial-gradient(110% 80% at 82% 30%, ${c(cur[1], 1)}, transparent 60%),` +
            `radial-gradient(130% 100% at 50% 95%, ${c(cur[2], 1)}, transparent 64%),` +
            `${c(cur[3], 1)}`;
    }

    function draw(now) {
        const t = reducedMotion ? 40 : (now - t0) / 1000;
        cur = cur.map((c, i) => mix(c, target[i], 0.05));
        if (!gl) return css();
        size();
        gl.uniform2f(u.res, canvas.width, canvas.height);
        gl.uniform1f(u.t, t);
        gl.uniform1f(u.shade, shade);
        ['c0', 'c1', 'c2', 'c3'].forEach((n, i) => gl.uniform3fv(u[n], cur[i]));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function loop(now) {
        raf = 0;
        if (!on) return;
        const busy = document.hidden || document.body.classList.contains('is-playing');
        if (!busy && now - last >= 1000 / fps) {
            last = now;
            draw(now);
        }
        raf = requestAnimationFrame(loop);
    }

    return {
        // `colors` : la palette de l'affiche ([[r, g, b] ×3], themes.js). Une quatrième, sombre, sert de fond.
        setColors(colors) {
            if (!Array.isArray(colors) || !colors.length) return;
            const v = colors.slice(0, 3).map(toVec);
            while (v.length < 3) v.push(v[0]);
            const deep = mix(v[0], [0.02, 0.02, 0.04], 0.7);
            target = [v[0], v[1], v[2], deep];
            if (reducedMotion || !on) draw(performance.now());
        },
        setImage() {
            /* plus utilisé : seules les couleurs comptent */
        },
        // intensity (0.15 à 1) : plus elle est forte, plus les couleurs sont lumineuses.
        setIntensity(intensity) {
            const v = Math.max(0.15, Math.min(1, Number(intensity) || 0.62));
            shade = 0.38 + v * 0.62;
        },
        setOn(value) {
            on = !!value;
            canvas.classList.toggle('is-on', on);
            if (on && !raf && !reducedMotion) raf = requestAnimationFrame(loop);
            if (on && reducedMotion) draw(performance.now());
        },
    };
}
