// Checks android/.../ScreenSleep.kt on a made-up clock (tools/flexfield_tests/test_screen_sleep.py compiles and runs both).
import com.feroz.flexviewer.ScreenSleep

private var passes = 0
private var fails = 0
private fun ok(label: String, cond: Boolean, info: Any? = "") { if (cond) passes++ else { fails++; println("FAIL $label $info") } }

private class Phone(var timeout: Long) {
    var t = 1_000_000L; var on = false; var timers = 0; var fired = 0; private var due: Long? = null
    val s = ScreenSleep({ t }, { ms -> due = t + ms; timers++ }, { timeout }, { on = it })
    fun hide() { due = null; s.hidden() }
    fun go(ms: Long) {
        val end = t + ms
        while (true) { val d = due ?: break; if (d > end) break; t = d; due = null; fired++; s.check() }
        t = end
    }
    val waiting get() = due != null
}

fun main() {
    val min = 60_000L; val sec = 1000L
    var p = Phone(30 * sec); p.s.shown()
    ok("on when the app opens", p.on)
    p.go(4 * min + 29 * sec); ok("still on just before", p.on)
    p.go(1 * sec); ok("let go at 5 min less the phone's own 30 s", !p.on)
    ok("no timer left", !p.waiting)
    p.s.touched(); ok("a touch brings it back", p.on)
    for (k in 1..600) { p.go(1 * sec); p.s.touched() }
    ok("on while touched for 10 min", p.on); ok("touches start no timers of their own", p.timers <= 5, p.timers)
    p.go(4 * min + 29 * sec); ok("5 min count from the last touch", p.on); p.go(1 * sec); ok("then let go", !p.on)

    p.s.page(true); ok("recording or Follow puts it on", p.on); p.go(120 * min); ok("two hours of it: still on", p.on && !p.waiting)
    p.s.page(true); p.s.page(false); ok("it ends: on, 5 min start now", p.on); p.go(4 * min); ok("4 min later: on", p.on); p.go(1 * min); ok("5 min later: off", !p.on)
    p.s.page(false); ok("an end without a start changes nothing", !p.on)

    p.s.touched(); p.s.hold("import"); p.s.hold("import"); p.go(20 * min); p.s.release("import"); p.go(20 * min); ok("two imports: on until the second ends", p.on)
    p.s.page(true); p.s.release("import"); p.go(20 * min); ok("one reason ends, the other still holds", p.on)
    p.s.page(false); p.go(5 * min); ok("all ended: off", !p.on)

    p.s.touched(); p.hide(); val f = p.fired; p.go(60 * min); ok("nothing runs in the background", p.fired == f)
    p.s.touched(); ok("nor starts there", !p.waiting)
    p.s.shown(); ok("back in front: on, 5 min anew", p.on); p.go(4 * min); ok("on", p.on); p.go(1 * min); ok("off", !p.on)

    p = Phone(10 * min); p.s.shown(); ok("a phone set to 10 min keeps its own time", !p.on && !p.waiting)
    p.s.page(true); ok("and is held on for a recording", p.on)
    p = Phone(-1); p.s.shown(); p.go(5 * min - 1); ok("no known timeout: 5 min", p.on); p.go(1); ok("then off", !p.on)
    println("$passes passed, $fails failed")
    if (fails > 0) System.exit(1)
}
