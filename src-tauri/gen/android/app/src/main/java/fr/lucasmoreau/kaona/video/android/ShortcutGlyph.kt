package fr.lucasmoreau.kaona.video.android

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.drawable.Drawable
import kotlin.math.PI
import kotlin.math.min

/**
 * Le pictogramme d'un raccourci de l'Accueil Kaona, dessiné au trait blanc comme les bannières :
 * « hdmi », la prise HDMI vue de face (le trapèze et sa languette) ; sinon, un engrenage (paramètres).
 */
class ShortcutGlyph(private val kind: String, private val density: Float) : Drawable() {
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
        color = Color.argb(240, 255, 255, 255)
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(170, 255, 255, 255)
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        val cx = b.exactCenterX()
        val cy = b.exactCenterY()
        val s = min(b.width(), b.height()).toFloat()
        if (kind == "hdmi") {
            // La prise : large en haut, les coins du bas coupés en biais.
            val w = s * 0.92f
            val h = s * 0.4f
            val l = cx - w / 2
            val t = cy - h / 2
            val cut = h * 0.42f
            line.strokeWidth = 1.6f * density
            val p = Path().apply {
                moveTo(l, t)
                lineTo(l + w, t)
                lineTo(l + w, t + h - cut)
                lineTo(l + w - cut * 1.3f, t + h)
                lineTo(l + cut * 1.3f, t + h)
                lineTo(l, t + h - cut)
                close()
            }
            canvas.drawPath(p, line)
            // La languette des contacts.
            val r = 1.2f * density
            canvas.drawRoundRect(RectF(l + w * 0.2f, t + h * 0.3f, l + w * 0.8f, t + h * 0.52f), r, r, fill)
        } else {
            // L'engrenage : des dents (un trait épais en pointillés) autour d'un anneau.
            val R = s * 0.42f
            val teeth = R * 0.85f
            val circ = (2 * PI * teeth).toFloat()
            line.strokeWidth = R * 0.32f
            line.strokeCap = Paint.Cap.BUTT
            line.pathEffect = DashPathEffect(floatArrayOf(circ / 16f, circ / 16f), 0f)
            canvas.drawCircle(cx, cy, teeth, line)
            line.pathEffect = null
            line.strokeWidth = R * 0.3f
            canvas.drawCircle(cx, cy, R * 0.58f, line)
            line.strokeCap = Paint.Cap.ROUND
        }
    }

    override fun setAlpha(alpha: Int) {
        line.alpha = alpha
        fill.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        line.colorFilter = colorFilter
        fill.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
