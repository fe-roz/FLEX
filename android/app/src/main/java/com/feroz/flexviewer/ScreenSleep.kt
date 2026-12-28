package com.feroz.flexviewer

/**
 * When the screen may go off: 5 minutes after the last touch, except while something holds it on (a track being
 * recorded, Follow, a map being imported). The app keeps the screen on until then; after that the phone's own
 * screen timeout does the rest, so that much is taken off the 5 minutes. A phone set to a longer timeout than
 * 5 minutes keeps its own.
 *
 * Plain Kotlin, all calls on one thread; MainActivity supplies the clock, the timer and the window flag.
 * There is never more than one timer, and a touch only notes the time.
 */
class ScreenSleep(
    private val now: () -> Long,
    private val later: (Long) -> Unit,          // call check() after this many ms
    private val phoneTimeout: () -> Long,
    private val keepOn: (Boolean) -> Unit
) {
    private val holds = HashMap<String, Int>()
    private var last = 0L
    private var shown = false
    private var pending = false
    private var on: Boolean? = null

    fun shown() { shown = true; restart() }
    /** The app is out of sight; the caller drops the timer. */
    fun hidden() { shown = false; pending = false }

    fun touched() { if (shown) restart() }

    /** Holds add up (two imports in a row); the 5 minutes start again when the last one ends. */
    fun hold(why: String) { holds[why] = (holds[why] ?: 0) + 1; apply() }
    fun release(why: String) {
        val n = holds[why] ?: return
        if (n > 1) holds[why] = n - 1 else holds.remove(why)
        if (holds.isEmpty()) restart()
    }
    /** The page's own hold: on or off, however often it says so. */
    fun page(on: Boolean) { if (on) { if (PAGE !in holds) hold(PAGE) } else release(PAGE) }

    fun check() { pending = false; apply() }

    private fun restart() { last = now(); apply() }
    private fun apply() {
        if (!shown) return
        if (holds.isNotEmpty()) { set(true); return }
        val left = last + AFTER_MS - phoneTimeout().coerceIn(0L, AFTER_MS) - now()
        set(left > 0)
        if (left > 0 && !pending) { pending = true; later(left) }
    }
    private fun set(v: Boolean) { if (on != v) { on = v; keepOn(v) } }

    companion object {
        const val AFTER_MS = 5 * 60_000L
        private const val PAGE = "page"
    }
}
