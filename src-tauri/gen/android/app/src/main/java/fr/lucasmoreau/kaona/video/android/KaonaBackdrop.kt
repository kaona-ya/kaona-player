package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.os.Build
import android.os.SystemClock
import android.view.View

/**
 * Le fond animé de l'Accueil Kaona : un petit programme de la carte graphique (AGSL, Android 13 et plus)
 * qui mêle quatre couleurs (celles de la sélection, ou une palette fixe) sur une base sombre de la même
 * teinte, avec des motifs qui se tordent lentement. Quatre effets :
 *  - 0 Aurore : des nappes de couleur dont l'espace ondule, comme une aurore boréale ;
 *  - 1 Soie : de larges plis de couleur qui glissent ;
 *  - 2 Tourbillon : les couleurs tournent autour du centre ;
 *  - 3 Liquide : des gouttes de couleur qui se rapprochent et se fondent.
 * Un grain d'un demi-niveau, différent à chaque image, casse les paliers des dégradés (banding).
 *
 * La vue est dessinée à mi-définition (calque matériel) puis agrandie : un dégradé n'a pas de détail à
 * perdre, et la carte graphique de la box respire. 30 images par seconde au plus.
 */
class KaonaBackdrop(context: Context) : View(context) {
    // Le programme n'est compilé qu'ici, sur la box : une erreur et l'accueil passe aux halos (jamais un
    // accueil qui plante à chaque appui sur Accueil).
    private val shader: RuntimeShader? = if (Build.VERSION.SDK_INT >= 33) {
        try {
            RuntimeShader(SRC)
        } catch (e: Throwable) {
            android.util.Log.w("KaonaBackdrop", "Effet indisponible : ${e.message}")
            null
        }
    } else null
    private val supported = shader != null
    private val paint = Paint()
    private val t0 = SystemClock.uptimeMillis()
    private var running = false

    var mode = 0
    var motion = 0.5f      // 0 : immobile ; 1 : ample et vif
    var intensity = 0.6f   // la force des couleurs sur la base
    var brightness = 0.5f  // la clarté d'ensemble
    private val colors = FloatArray(15)

    init {
        setLayerType(LAYER_TYPE_HARDWARE, null)
        shader?.let { paint.shader = it }
    }

    val isSupported get() = supported

    /** Les quatre couleurs et la base (ints ARGB), dans cet ordre. */
    fun setPalette(p: IntArray) {
        for (i in 0 until 5) {
            val c = p.getOrElse(i) { Color.DKGRAY }
            colors[i * 3] = Color.red(c) / 255f
            colors[i * 3 + 1] = Color.green(c) / 255f
            colors[i * 3 + 2] = Color.blue(c) / 255f
        }
        invalidate()
    }

    fun start() {
        if (running) return
        running = true
        postInvalidateOnAnimation()
    }

    fun stop() {
        running = false
    }

    override fun onDraw(canvas: Canvas) {
        val s = shader ?: return
        try {
            drawWith(s, canvas)
        } catch (e: Throwable) {
            android.util.Log.w("KaonaBackdrop", "Dessin impossible : ${e.message}")
            running = false
        }
    }

    private fun drawWith(s: RuntimeShader, canvas: Canvas) {
        val secs = (SystemClock.uptimeMillis() - t0) / 1000f
        s.setFloatUniform("res", width.toFloat(), height.toFloat())
        s.setFloatUniform("t", secs * (0.15f + motion * 1.7f))
        s.setFloatUniform("warp", 0.25f + motion * 0.9f)
        s.setFloatUniform("amt", 0.35f + intensity * 0.65f)
        s.setFloatUniform("light", 0.5f + brightness * 0.8f)
        s.setIntUniform("mode", mode)
        s.setFloatUniform("c0", colors[0], colors[1], colors[2])
        s.setFloatUniform("c1", colors[3], colors[4], colors[5])
        s.setFloatUniform("c2", colors[6], colors[7], colors[8])
        s.setFloatUniform("c3", colors[9], colors[10], colors[11])
        s.setFloatUniform("base", colors[12], colors[13], colors[14])
        canvas.drawPaint(paint)
        if (running && motion > 0f) postOnAnimationDelayed({ invalidate() }, 33)
    }

    companion object {
        private const val SRC = """
uniform float2 res;
uniform float t;
uniform float warp;
uniform float amt;
uniform float light;
uniform int mode;
uniform float3 c0;
uniform float3 c1;
uniform float3 c2;
uniform float3 c3;
uniform float3 base;

float hash(float2 p) { return fract(sin(dot(p, float2(12.9898, 78.233))) * 43758.5453); }

float3 mix4(float2 p, float tt) {
    float2 b0 = float2(sin(tt * 0.31) * 1.1, cos(tt * 0.27) * 0.7);
    float2 b1 = float2(cos(tt * 0.23 + 2.0) * 1.2, sin(tt * 0.35 + 1.0) * 0.8);
    float2 b2 = float2(sin(tt * 0.19 + 4.0) * 1.0, cos(tt * 0.29 + 3.0) * 0.9);
    float2 b3 = float2(cos(tt * 0.26 + 5.0) * 1.3, sin(tt * 0.21 + 0.5) * 0.6);
    float w0 = 1.0 / pow(dot(p - b0, p - b0) + 0.35, 2.0);
    float w1 = 1.0 / pow(dot(p - b1, p - b1) + 0.35, 2.0);
    float w2 = 1.0 / pow(dot(p - b2, p - b2) + 0.35, 2.0);
    float w3 = 1.0 / pow(dot(p - b3, p - b3) + 0.35, 2.0);
    return (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / (w0 + w1 + w2 + w3);
}

// Quatre couleurs le long d'une valeur qui tourne (0..1, bouclée).
float3 band(float v) {
    float x = fract(v) * 4.0;
    float3 a = x < 1.0 ? c0 : x < 2.0 ? c1 : x < 3.0 ? c2 : c3;
    float3 b = x < 1.0 ? c1 : x < 2.0 ? c2 : x < 3.0 ? c3 : c0;
    return mix(a, b, smoothstep(0.0, 1.0, fract(x)));
}

half4 main(float2 fc) {
    float2 uv = fc / res;
    float2 p = uv * 2.0 - 1.0;
    p.x *= res.x / res.y;
    float3 col;
    if (mode == 1) {
        // Soie : de larges plis qui glissent.
        float2 q = p;
        q += warp * 0.5 * float2(sin(q.y * 1.7 + t * 0.21), cos(q.x * 1.3 - t * 0.17));
        float v = q.x * 0.35 + 0.25 * sin(q.y * 2.2 + t * 0.13) + 0.15 * sin(q.x * 3.1 - t * 0.11) + t * 0.02;
        col = band(v);
    } else if (mode == 2) {
        // Tourbillon : les couleurs tournent autour du centre, plus vite près de lui.
        float r = length(p);
        float a = atan(p.y, p.x) + (2.4 * warp) * exp(-r * 1.1) * sin(t * 0.09) + t * 0.05;
        float2 q = r * float2(cos(a), sin(a));
        q += warp * 0.3 * float2(sin(q.y * 2.0 + t * 0.1), cos(q.x * 2.0 - t * 0.12));
        col = mix(mix4(q, t), band(a / 6.2831 + r * 0.35 - t * 0.015), 0.45);
    } else if (mode == 3) {
        // Liquide : des gouttes qui se rapprochent et se fondent.
        float2 q = p + warp * 0.25 * float2(sin(p.y * 3.0 + t * 0.2), cos(p.x * 2.6 - t * 0.18));
        float3 acc = float3(0.0);
        float wsum = 0.0;
        for (int i = 0; i < 6; i++) {
            float fi = float(i);
            float2 c = float2(sin(t * (0.13 + fi * 0.031) + fi * 1.7) * 1.2, cos(t * (0.11 + fi * 0.027) + fi * 2.3) * 0.75);
            float d = length(q - c);
            float w = exp(-d * d * 3.2);
            float3 cc = i == 0 ? c0 : i == 1 ? c1 : i == 2 ? c2 : i == 3 ? c3 : i == 4 ? c1 : c2;
            acc += cc * w;
            wsum += w;
        }
        col = mix(base, acc / max(wsum, 0.0001), smoothstep(0.02, 0.6, wsum));
    } else {
        // Aurore : des nappes de couleur dont l'espace ondule.
        float r = length(p);
        float ang = atan(p.y, p.x) + (0.9 * sin(t * 0.05) + 0.5) * exp(-r * 0.9) * warp;
        float2 q = r * float2(cos(ang), sin(ang));
        q += warp * 0.42 * float2(sin(q.y * 1.4 + t * 0.09), cos(q.x * 1.2 - t * 0.07));
        q += warp * 0.28 * float2(sin(q.y * 2.3 - t * 0.06 + 1.7), cos(q.x * 2.1 + t * 0.08 + 2.9));
        col = mix4(q, t);
    }
    col = mix(base, col, amt);
    col *= light * (1.0 - 0.22 * smoothstep(0.7, 1.9, length(uv * 2.0 - 1.0)));
    col += (hash(fc + fract(t * 7.13) * 97.0) - 0.5) * (1.6 / 255.0);
    return half4(half3(col), 1.0);
}
"""
    }
}
