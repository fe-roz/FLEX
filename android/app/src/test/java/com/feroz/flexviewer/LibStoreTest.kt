package com.feroz.flexviewer

import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** What people add on the phone (LibStore.kt): notes, pages and settings kept, and sync files between two made-up phones. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LibStoreTest {
    /** A phone: the same app with files of its own. */
    private class Phone(name: String) {
        val dir = File(RuntimeEnvironment.getApplication().filesDir, name).apply { mkdirs() }
        val ctx: Context = object : ContextWrapper(RuntimeEnvironment.getApplication()) { override fun getFilesDir() = dir }
        val maps = MapStore(ctx)
        var lib = LibStore(ctx, maps)
        fun again() { lib = LibStore(ctx, maps) }
        fun line(seq: Int, text: String) = JSONObject().put("dev", lib.device).put("seq", seq).put("id", "${lib.device}.$seq").put("op", "note.set").put("text", text).toString()
        fun texts(scope: String) = lib.read(scope).trim().lines().filter { it.isNotBlank() }.mapNotNull { try { JSONObject(it).getString("text") } catch (_: Exception) { null } }
    }
    private val a = Phone("a"); private val b = Phone("b")
    private val scope = "p-sample"
    private val manifest = """{"format":"flex-sync","project":{"id":"sample","name":"Sample project"},"from":{"dev":"x"}}"""

    private fun page(p: Phone, text: String) = JSONObject(p.lib.putBlobB64(Base64.getEncoder().encodeToString(text.toByteArray()), "jpg")).let { it.getString("h") + "." + it.getString("ext") }
    private fun sync(p: Phone, vararg pages: String): ByteArray {
        val all = JSONArray(p.lib.read(scope).trim().lines().filter { it.isNotBlank() }.map { JSONObject(it) }); val f = File(p.dir, "out.zip")
        p.lib.writeSync(f, manifest, JSONObject().put(scope, all).toString(), JSONArray(pages.toList()).toString())
        return f.readBytes()
    }
    private fun zip(vararg files: Pair<String, ByteArray>): ByteArray = ByteArrayOutputStream().also { o -> ZipOutputStream(o).use { z -> files.forEach { (n, t) -> z.putNextEntry(ZipEntry(n)); z.write(t); z.closeEntry() } } }.toByteArray()

    @Test fun aPhoneWritesOnlyItsOwnLines() {
        val dev = a.lib.device; a.again(); assertEquals(dev, a.lib.device); assertFalse(dev == b.lib.device)
        assertTrue(a.lib.append(scope, a.line(1, "first"))); assertTrue(a.lib.append(scope, a.line(2, "sec\nond")))
        assertFalse(a.lib.append(scope, b.line(1, "another phone's"))); assertFalse(a.lib.append(scope, a.line(0, "no number"))); assertFalse(a.lib.append("../maps", a.line(3, "elsewhere"))); assertFalse(a.lib.append(scope, "not json"))
        a.again(); assertEquals(listOf("first", "sec\nond"), a.texts(scope)); assertEquals("", a.lib.read("p-other"))
    }

    @Test fun aNoteIsNotLostToOneCutShort() {
        a.lib.append(scope, a.line(1, "first"))
        File(a.lib.root, "$scope/log-${a.lib.device}.jsonl").appendText(a.line(2, "the phone went off here").dropLast(9))
        assertTrue(a.lib.append(scope, a.line(3, "after")))
        assertEquals(listOf("first", "after"), a.texts(scope))
    }

    @Test fun aSyncFileCarriesNotesAndPagesBothWaysOnce() {
        a.lib.append(scope, a.line(1, "from a")); val h = page(a, "a made-up page")
        val z = sync(a, h, h.replace(".jpg", ".png")); var r = b.lib.importSync(z.inputStream())
        assertTrue(r.toString(), r.getBoolean("ok")); assertEquals(1, r.getInt("entries")); assertEquals(1, r.getInt("pages")); assertEquals("Sample project", b.lib.projectName("sample"))
        assertEquals("a made-up page", b.lib.blobFile(h)!!.readText()); assertEquals(listOf("from a"), b.texts(scope))
        r = b.lib.importSync(z.inputStream()); assertEquals(0, r.getInt("entries")); assertEquals(0, r.getInt("pages")); assertEquals(1, b.texts(scope).size)
        b.lib.append(scope, b.line(1, "from b")); a.lib.append(scope, a.line(2, "a again"))
        assertEquals(1, a.lib.importSync(sync(b).inputStream()).getInt("entries")); assertEquals(1, b.lib.importSync(sync(a).inputStream()).getInt("entries"))
        assertEquals(setOf("from a", "from b", "a again"), a.texts(scope).toSet()); assertEquals(a.texts(scope).toSet(), b.texts(scope).toSet())
    }

    @Test fun aBrokenSyncFileAddsNoNotes() {
        for (i in 1..400) a.lib.append(scope, a.line(i, "note $i " + LibStore.sha256("$i".toByteArray())))
        val z = sync(a); try { b.lib.importSync(z.copyOf(z.size / 2).inputStream()) } catch (_: Exception) {}
        assertEquals("", b.lib.read(scope))
        assertTrue(b.lib.importSync(zip("photo.jpg" to ByteArray(9)).inputStream()).getString("error").contains("Not a FLEX sync file"))
        assertFalse(b.lib.importSync(zip("manifest.json" to "{\"format\":\"else\"}".toByteArray()).inputStream()).getBoolean("ok"))
    }

    @Test fun onlyWhatIsWhatItSaysComesIn() {
        val right = "right".toByteArray(); val h = LibStore.sha256(right); val wrong = LibStore.sha256("other".toByteArray())
        val good = """{"dev":"dev1","seq":1,"id":"dev1.1","text":"good"}"""
        val lines = listOf(good, """{"dev":"../../x","seq":1,"id":"../../x.1","text":"out"}""", """{"dev":"dev1","seq":2,"id":"dev1.9","text":"wrong id"}""", "cut {").joinToString("\n")
        val r = b.lib.importSync(zip("manifest.json" to manifest.toByteArray(), "logs/$scope/log-dev1.jsonl" to lines.toByteArray(), "logs/../log-dev1.jsonl" to good.toByteArray(),
            "blobs/$h.jpg" to right, "blobs/$wrong.jpg" to right, "blobs/$h.exe" to right).inputStream())
        assertEquals(r.toString(), 1, r.getInt("entries")); assertEquals(1, r.getInt("pages")); assertEquals(listOf("good"), b.texts(scope))
        assertNotNull(b.lib.blobFile("$h.jpg")); assertNull(b.lib.blobFile("$wrong.jpg")); assertNull(b.lib.blobFile("../device.json")); assertNull(b.lib.blobFile("$h.exe"))
        assertEquals(listOf("log-dev1.jsonl"), File(b.lib.root, scope).list()!!.toList())
    }

    @Test fun aPageIsKeptOnce() {
        val h = page(a, "same"); assertEquals(h, page(a, "same")); assertEquals(listOf(h), File(a.lib.root, "blobs").list()!!.toList()); assertEquals("null", a.lib.putBlobB64("%%%", "jpg")); assertEquals("null", a.lib.putBlobB64("AAAA", "exe"))
        assertFalse(a.lib.dropBlob("../kv.json")); assertTrue(a.lib.dropBlob(h)); assertNull(a.lib.blobFile(h)); assertFalse(a.lib.dropBlob(h))
    }

    /** A photographed page: turned as the camera held it, at most 2400 on its long side. As on Android 8, where the app does
     *  both by itself; newer phones' own reader (ImageDecoder) does not run on a computer. */
    @Test @Config(sdk = [26]) fun aPhotoBecomesAReadablePage() {
        val f = File(a.dir, "Scan 1.jpg"); val bmp = Bitmap.createBitmap(3000, 1500, Bitmap.Config.ARGB_8888); bmp.eraseColor(Color.BLUE); android.graphics.Canvas(bmp).drawRect(0f, 0f, 1500f, 1500f, android.graphics.Paint().apply { color = Color.RED })
        f.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        ExifInterface(f.path).apply { setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString()); saveAttributes() }
        val tif = File(a.dir, "Sheet.TIF").apply { writeText("II*") }; val no = File(a.dir, "notes.jpg").apply { writeText("no picture") }
        val r = a.lib.addPages(listOf(f, tif, no).map { Uri.fromFile(it) }) {}
        val p = r.getJSONArray("pages").getJSONObject(0); val got = BitmapFactory.decodeFile(a.lib.blobFile(p.getString("h") + ".jpg")!!.path)
        assertEquals("Scan 1.jpg", p.getString("name")); assertEquals(1200 to 2400, got.width to got.height); assertEquals(1200 to 2400, p.getInt("w") to p.getInt("ht"))
        assertTrue("the left half is on top", Color.red(got.getPixel(600, 300)) > 200 && Color.blue(got.getPixel(600, 2100)) > 200)
        assertEquals(1, r.getJSONArray("tiffs").length()); assertEquals("II*", a.lib.tmpFile(r.getJSONArray("tiffs").getJSONObject(0).getString("token"))!!.readText())
        assertEquals("notes.jpg", r.getJSONArray("failed").getString(0)); a.lib.clearTmp(); assertNull(a.lib.tmpFile(r.getJSONArray("tiffs").getJSONObject(0).getString("token")))
    }

    @Test fun settingsAndProjectsStay() {
        assertTrue(a.lib.kvSet("k", "v")); assertTrue(a.lib.kvSet("k2", "é\n\"")); assertFalse(a.lib.kvSet("big", "x".repeat(200_001)))
        assertTrue(a.lib.setProject("sample", "Sample")); assertTrue(a.lib.setProject("sample", "")); assertFalse(a.lib.setProject("../x", "No"))
        File(a.lib.root, "kv.json.tmp").writeText("{\"k\":"); a.again()       // the phone went off while the settings were written
        assertEquals("v", a.lib.kvGet("k")); assertEquals("é\n\"", a.lib.kvGet("k2")); assertEquals("", a.lib.kvGet("none")); assertEquals("Sample", a.lib.projectName("sample")); assertEquals(1, a.lib.projects().length())
    }

    @Test fun settingsThatCannotBeReadAreSetAside() {
        assertTrue(a.lib.kvReadable()); assertTrue(a.lib.kvSet("k", "v")); assertTrue(a.lib.kvReadable())
        File(a.lib.root, "kv.json").writeText("{\"k\":\"v"); a.again(); assertFalse(a.lib.kvReadable()); assertEquals("", a.lib.kvGet("k"))
        assertTrue(a.lib.kvSet("k2", "new")); assertTrue(a.lib.kvReadable()); assertEquals("new", a.lib.kvGet("k2"))
        assertEquals("{\"k\":\"v", a.lib.root.listFiles()!!.single { it.name.startsWith("kv-unread-") }.readText())
    }

    @Test fun aSharedSurveyFileWaitsForItsStation() {
        val f = File(a.dir, "sample.csv").apply { writeText("from,to\n") }; val u = Uri.fromFile(f)
        assertTrue(a.lib.isSurveyFile(u, "")); assertFalse(a.lib.isSurveyFile(Uri.fromFile(File("map.zip")), "")); assertNull(a.lib.takeSurveyFile(u))
        assertEquals("from,to\n", JSONObject(a.lib.kvGet("incoming_survey")).getString("text"))
        f.writeText("x".repeat(190_001)); assertTrue(a.lib.takeSurveyFile(u)!!.contains("too big")); assertEquals("sample.csv", JSONObject(a.lib.kvGet("incoming_survey")).getString("name"))
        assertTrue(a.lib.takeSurveyFile(Uri.fromFile(File(a.dir, "gone.csv")))!!.contains("Could not read"))
    }
}
