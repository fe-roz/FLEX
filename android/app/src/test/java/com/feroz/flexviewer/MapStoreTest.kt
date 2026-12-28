package com.feroz.flexviewer

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/** Maps on the phone (MapStore.kt): a zip in, an update over it, the log, and what is left when something goes wrong. Made-up maps. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MapStoreTest {
    private val ctx = RuntimeEnvironment.getApplication()
    private val store = MapStore(ctx)
    private val staging = File(store.root, ".staging")

    private fun zip(vararg files: Pair<String, String>): ByteArray = ByteArrayOutputStream().also { o ->
        ZipOutputStream(o).use { z -> files.forEach { (n, t) -> z.putNextEntry(ZipEntry(n)); z.write(t.toByteArray()); z.closeEntry() } }
    }.toByteArray()
    private fun caves(name: String, more: String = "") = "caves.json" to """{"surveys":[{"meta":{"name":"not this one"}}],"meta":{"extra":{"name":"nor this"},"name":"$name","format_version":3},"x":"$more"}"""
    private fun stage(z: ByteArray, s: MapStore = store) = s.stage(z.inputStream()) { _, _ -> }
    private fun bring(z: ByteArray, target: String? = null): String { val s = stage(z); return store.commit(s.dir, s.name, s.formatVersion, target, "T") }
    private fun export(id: String) = store.exportDir(id)!!.list()!!.sorted()
    private fun said(f: () -> Unit): String { try { f() } catch (e: Exception) { return e.message ?: "" }; fail("nothing was refused"); return "" }
    private val simple = arrayOf("terrain.glb" to "ground", "tex_sat.jpg" to "picture")

    @Test fun aMapComesInWithItsNameAndOnlyItsOwnFiles() {
        val id = bring(zip("Sample/terrain.glb" to "ground", "Sample/tex_sat.jpg" to "picture", "Sample/tex_sat_0_1.jpg" to "tile", "Sample/ridge_points.bin" to "noise returns",
            "Sample/caves.json" to caves("Sample Ridge").second, "Sample/read me.txt" to "no", "../../outside.jpg" to "no", "Sample/viewer.html" to "no"))
        assertEquals(listOf("caves.json", "ridge_points.bin", "terrain.glb", "tex_sat.jpg", "tex_sat_0_1.jpg"), export(id))
        assertEquals("ground", File(store.exportDir(id), "terrain.glb").readText())
        val m = store.listMaps().getJSONObject(0)
        assertEquals("Sample Ridge", m.getString("name")); assertEquals(3, m.getInt("formatVersion")); assertEquals(1, m.getInt("logCount"))
        assertEquals(store.dirSize(store.exportDir(id)!!), m.getLong("size"))
        assertTrue(staging.list()!!.isEmpty())
    }

    /** What the exporter writes for ridgewalking, noise returns included, must not be left out on the way in. */
    @Test fun everyKindOfDataFileIsKept() {
        val all = listOf("tex_hs.jpg", "tex_hsb.jpg", "tex_slope.jpg", "tex_x1.jpg", "walls.bin", "features.json", "trees.bin", "trees.json", "brush.bin", "brush.json", "docs.json",
            "docs_" + "a".repeat(64) + ".jpg", "ridge_points.bin", "ridge_shapes.bin", "ridge_patches.bin", "ridge.json", "ridge_features.json", "ridge_marks.json", "manifest.json")
        val id = bring(zip(*simple, caves("Sample"), *all.map { it to "x" }.toTypedArray()))
        assertEquals((all + listOf("terrain.glb", "tex_sat.jpg", "caves.json")).sorted(), export(id))
    }

    @Test fun whatIsNotAMapIsRefusedAndLeavesNothing() {
        assertTrue(said { stage(zip("photo.jpg" to "x")) }.contains("not a FLEX export"))
        val whole = zip("terrain.glb" to (1..20000).joinToString { (it * 7919 % 10007).toString() }, caves("Sample"))
        said { stage(whole.copyOf(whole.size / 2)) }
        assertTrue(staging.list()!!.isEmpty()); assertEquals(0, store.listMaps().length())
    }

    @Test fun aNewerExportReplacesTheDataAndKeepsWhatIsTheUsers() {
        val id = bring(zip(*simple, "trees.bin" to "trees", caves("Sample")))
        assertTrue(store.rename(id, "  My own name ")); assertTrue(store.updateInfo(id) { it.put("project", "p1") })
        assertTrue(store.appendLogLine(id, """{"op":"mine"}"""))
        assertEquals(id, store.matches("sample").getJSONObject(0).getString("id")); assertEquals(id, store.matches("MY OWN NAME").getJSONObject(0).getString("id")); assertEquals(0, store.matches("").length())
        assertEquals(id, bring(zip("terrain.glb" to "newer", caves("Sample")), id))
        assertEquals(listOf("caves.json", "terrain.glb"), export(id)); assertEquals("newer", File(store.exportDir(id), "terrain.glb").readText())
        val info = store.readInfo(id)!!
        assertEquals("My own name", info.getString("name")); assertEquals("p1", info.getString("project"))
        assertEquals(listOf("map.import", "mine", "map.update"), store.readLog(id).trim().lines().map { JSONObject(it).getString("op") })
        assertEquals(1, store.listMaps().length())
    }

    @Test fun thePhoneGoingOffInTheMiddleOfAnUpdateLeavesTheOldMap() {
        val id = bring(zip(*simple, caves("Sample")))
        val ex = store.exportDir(id)!!
        assertTrue(ex.renameTo(File(ex.parentFile, "export.old"))); File(ex.parentFile, "export.new").mkdirs()
        val again = MapStore(ctx)
        assertEquals(listOf("caves.json", "terrain.glb", "tex_sat.jpg"), again.exportDir(id)!!.list()!!.sorted())
        assertEquals(listOf("export", "map.json", "user"), again.mapDir(id)!!.list()!!.sorted())
    }

    private fun manifest(files: Map<String, String>, exported: String): JSONObject {
        val inf = files.mapValues { MapUpdate.FileInfo(it.value.length.toLong(), LibStore.sha256(it.value.toByteArray())) }
        return JSONObject().put("format", 1).put("map_id", "m1").put("name", "Sample").put("exported", exported).put("files_hash", MapUpdate.filesHash(inf))
            .put("files", JSONObject().also { o -> inf.forEach { (n, i) -> o.put(n, JSONObject().put("size", i.size).put("sha256", i.sha256)) } })
    }

    @Test fun anUpdateGoesToTheMapItWasMadeForAndNoOther() {
        val (cn, ct) = caves("Sample"); val one = mapOf("terrain.glb" to "ground", "tex_sat.jpg" to "picture", cn to ct); val two = mapOf("terrain.glb" to "newer", "tex_sat.jpg" to "picture", cn to ct)
        val m1 = manifest(one, "day 1"); val m2 = manifest(two, "day 2")
        fun update(bytes: String) = zip("update.json" to JSONObject().put("format", 1).put("kind", "update").put("map_id", "m1").put("name", "Sample").put("manifest", m2)
            .put("base", JSONObject().put("files_hash", m1.getString("files_hash")).put("exported", "day 1")).put("add", org.json.JSONArray()).put("replace", org.json.JSONArray(listOf("terrain.glb")))
            .put("remove", org.json.JSONArray()).put("bytes", 5).toString(), "terrain.glb" to bytes)
        val none = stage(update("newer")); assertTrue(store.findForUpdate(none.update!!, null).second!!.contains("not on this phone")); store.discard(none.token)
        bring(zip(*simple, caves("Other")))
        val id = bring(zip(*one.toList().toTypedArray(), "manifest.json" to m1.toString())); store.appendLogLine(id, """{"op":"mine"}""")

        val bad = stage(update("wrong")); assertEquals(id to null, store.findForUpdate(bad.update!!, null))
        assertTrue(said { store.applyUpdate(bad.dir, bad.update!!, id, "T") }.contains("damaged")); assertEquals("ground", File(store.exportDir(id), "terrain.glb").readText())
        val good = stage(update("newer")); assertEquals(id, store.applyUpdate(good.dir, good.update!!, id, "T"))
        assertEquals("newer", File(store.exportDir(id), "terrain.glb").readText()); assertEquals("picture", File(store.exportDir(id), "tex_sat.jpg").readText())
        assertEquals("day 2", store.readInfo(id)!!.getString("exported")); assertTrue(store.readLog(id).contains("mine")); assertTrue(staging.list()!!.isEmpty())
        val twice = stage(update("newer")); assertTrue(store.findForUpdate(twice.update!!, null).second!!.contains("another version"))
    }

    @Test fun aLineOfTheLogIsNeverLostToTheOneBefore() {
        val id = bring(zip(*simple, caves("Sample"))); val f = File(store.userDir(id), "log.jsonl")
        assertTrue(store.appendLogLine(id, "{\"op\":\"a\",\n\"x\":1}")); assertFalse(store.appendLogLine(id, "not json")); assertFalse(store.appendLogLine("nosuch", "{}"))
        assertEquals(2, store.readLog(id).trim().lines().size)
        f.appendText("""{"op":"cut sh"""); assertTrue(store.appendLogLine(id, """{"op":"after"}"""))       // the phone went off while a line was written
        assertEquals("after", JSONObject(store.readLog(id).trim().lines().last()).getString("op"))
    }

    @Test fun namesFromAPageCannotLeadOutOfTheMaps() {
        for (bad in listOf("", ".", "..", "../library", ".staging", "a/b", "a\\b", "x".repeat(65))) assertNull(bad, store.mapDir(bad))
        for (bad in listOf("", "../map.json", "map.json", "user/log.jsonl", "tex_sat_100_1.jpg", "docs_x.jpg", "update.json")) assertFalse(bad, MapStore.isDataFile(bad))
        assertFalse(store.delete("..")); assertNull(store.stagedDir("../x"))
        val id = bring(zip(*simple, caves("Sample"))); assertTrue(store.delete(id)); assertNull(store.mapDir(id)); assertEquals(0, store.listMaps().length())
    }

    @Test fun anOldExportInOneFileIsTakenApart() {
        val b = { s: String -> Base64.getEncoder().encodeToString(s.toByteArray()) }; val long = "a longer picture ".repeat(9000)
        val page = "<script>\nconst TERRAIN_GLB_B64 = \"${b("the ground of it")}\";\nconst TERRAIN_TEX_B64 = \"${b(long)}\";\nconst TERRAIN_WALLS_B64 = \"PLACEHOLDER_WALLS_B64\";\n" +
            "try { window.CAVES_DATA = ${caves("Old Sample", "a } ; } \\\" b".repeat(700)).second}; }\ncatch (e) { window.CAVES_DATA = {\"surveys\":[]}; }\n</script>"
        val id = bring(zip("viewer.html" to page))
        assertEquals(listOf("caves.json", "terrain.glb", "tex_sat.jpg"), export(id))
        assertEquals("the ground of it", File(store.exportDir(id), "terrain.glb").readText()); assertEquals(long, File(store.exportDir(id), "tex_sat.jpg").readText())
        assertEquals("Old Sample", store.readInfo(id)!!.getString("name")); assertNotNull(JSONObject(File(store.exportDir(id), "caves.json").readText()))
    }

    @Test fun aMapsOwnDataIsSharedWhole() {
        val id = bring(zip(*simple, caves("Sample"))); val out = File(ctx.cacheDir, "out.zip")
        store.zipUserData(id, mapOf("tracks.json" to "[1]", "../evil.json" to "no"), out)
        ZipFile(out).use { z -> assertEquals(listOf("map.json", "tracks.json", "user/log.jsonl"), z.entries().toList().map { it.name }.sorted()); assertEquals("[1]", z.getInputStream(z.getEntry("tracks.json")).reader().readText()) }
    }
}
