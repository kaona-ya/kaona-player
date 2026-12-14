package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.view.View
import kotlin.random.Random

/**
 * Une couche posée sur le film (au-dessus de la vidéo, sous les commandes de Kaona), pour les télés qui
 * montrent des paliers dans les dégradés sombres ou une image trop claire. La box envoie le film tel quel
 * (Dolby Vision, HDR) : on ne peut pas toucher à ses pixels, seulement poser une couche dessus.
 *  - grain (0 à 100) : un grain fin, animé, à moyenne nulle (des points un peu plus clairs et d'autres un
 *    peu plus sombres) : il casse les paliers à l'œil sans relever les noirs ;
 *  - dim (0 à 60) : un voile noir, en % : toute l'image baisse d'autant.
 * Réglages dans « kaona_display » (grain, dim), choisis dans les Réglages de Kaona Video.
 */
class PictureOverlay(ctx: Context) : View(ctx) {
    private val tiles: List<Bitmap> = List(4) { seed -> noiseTile(seed) }
    private val paint = Paint().apply { isFilterBitmap = false }
    private val dimPaint = Paint().apply { color = Color.BLACK }
    private val matrix = Matrix()
    private val rnd = Random(7)
    private var frame = 0
    var grain = 0
        private set
    var dim = 0
        private set

    init {
        setWillNotDraw(false)
        isFocusable = false
        isClickable = false
    }

    fun set(grain: Int, dim: Int) {
        this.grain = grain.coerceIn(0, 100)
        this.dim = dim.coerceIn(0, 60)
        visibility = if (this.grain == 0 && this.dim == 0) GONE else VISIBLE
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        if (dim > 0) {
            dimPaint.alpha = dim * 255 / 100
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), dimPaint)
        }
        if (grain > 0) {
            // Une autre tuile et un autre décalage à chaque image : le grain bouge comme celui d'un film.
            val shader = BitmapShader(tiles[frame % tiles.size], Shader.TileMode.REPEAT, Shader.TileMode.REPEAT)
            matrix.setTranslate(rnd.nextInt(TILE).toFloat(), rnd.nextInt(TILE).toFloat())
            shader.setLocalMatrix(matrix)
            paint.shader = shader
            // 100 % : un grain encore discret (alpha max ~ 26 % sur les points les plus marqués).
            paint.alpha = grain * 255 / 100
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
            frame++
            // Environ 24 images par seconde, comme le grain d'un film.
            postInvalidateDelayed(41)
        }
    }

    companion object {
        private const val TILE = 256

        // Des points blancs ou noirs, à faible opacité et de signe aléatoire : en moyenne, rien ne change.
        private fun noiseTile(seed: Int): Bitmap {
            val r = Random(seed * 7919 + 13)
            val px = IntArray(TILE * TILE) {
                val n = (r.nextFloat() + r.nextFloat() + r.nextFloat()) / 3f - 0.5f // à peu près gaussien
                val a = (kotlin.math.abs(n) * 2f * 66f).toInt().coerceIn(0, 66)
                if (n >= 0) Color.argb(a, 255, 255, 255) else Color.argb(a, 0, 0, 0)
            }
            return Bitmap.createBitmap(px, TILE, TILE, Bitmap.Config.ARGB_8888)
        }

        fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences("kaona_display", Context.MODE_PRIVATE)
    }
}
