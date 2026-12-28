package com.feroz.flexviewer

import android.content.Context
import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.RandomAccessFile
import java.io.Reader
import java.security.SecureRandom
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Where FLEX Field keeps maps, and everything that reads or writes them.
 *
 *   files/maps/<id>/map.json          name, dates, size (this file)
 *   files/maps/<id>/export/...        the export's data files, replaced on update
 *   files/maps/<id>/user/log.jsonl    the map's own log (imported, updated), one JSON entry per line
 *
 * What people add (notes, documents, leads, field survey) belongs to the
 * map's project and lives in the library (LibStore), not here.
 * `export/` is the only part an update replaces; `user/` is the user's and is
 * never touched by an import. All of it is app-private storage.
 */
class MapStore(private val ctx: Context) {

    val root: File = File(ctx.filesDir, "maps").apply { mkdirs() }
    private val staging: File = File(root, ".staging").apply { mkdirs() }

    init {
        // An update (or a full replace) stopped half way, e.g. the phone switched off: the old map is put back whole.
        try { root.listFiles()?.forEach { d -> if (d.isDirectory && !d.name.startsWith(".")) MapUpdate.recover(File(d, "export")) } } catch (_: Exception) {}
    }

    companion object {
        /** The data files an export carries. Nothing else is extracted. */
        val DATA_FILES = setOf("terrain.glb", "tex_sat.jpg", "tex_hs.jpg", "tex_hsb.jpg", "tex_slope.jpg", "walls.bin", "caves.json")
        /** Texture tiles of a big export (tex_sat_<col>_<row>.jpg, tex_hs_…), see tex_tiles.py. */
        private val TILE_RE = Regex("^tex_(sat|hs|hsb|slope)_[0-9]{1,2}_[0-9]{1,2}\\.jpg$")
        /** More maps of the project's own, one picture each (tex_x1.jpg … tex_x9.jpg; caves.json meta extra_maps names them). */
        private val EXTRA_RE = Regex("^tex_x[1-9]\\.jpg$")
        /** Documents of the project that belong to the export: docs.json and one image per page (docs_<sha256>.<ext>), see viewer_inline.py. */
        private val DOC_RE = Regex("^docs_[0-9a-f]{64}\\.(jpg|jpeg|png|webp)$")
        /** V2 - Ridgewalking (an export made with that box ticked): returns below ground, shapes, guessed openings, the step's summary (its hillshade with brush is tex_hsb.jpg, above). */
        val RIDGE_FILES = setOf("ridge_points.bin", "ridge_shapes.bin", "ridge_patches.bin", "ridge.json", "ridge_features.json", "ridge_marks.json")
        /** Surface features of the project (an export made with "Include surface features"), view only: libs/viewer-features.js. */
        const val FEATURES_FILE = "features.json"
        /** Trees and brush (an export made with that box ticked): one simple solid a tree or bush, libs/trees.js; trees.json has the count and detail. */
        const val TREES_FILE = "trees.bin"
        const val TREES_INFO = "trees.json"
        /** The brush grid drawn as low blocks (an export with ridgewalking): libs/brush-blocks.js; brush.json has the grid's place and the classes. */
        const val BRUSH_FILE = "brush.bin"
        const val BRUSH_INFO = "brush.json"
        /** The export's manifest (every data file with size and sha256: what an update is checked against) and what the last update did. */
        const val MANIFEST_FILE = MapUpdate.MANIFEST
        fun isDataFile(name: String): Boolean = name == MANIFEST_FILE || name == MapUpdate.VERSION_FILE || name in DATA_FILES || name in RIDGE_FILES || name == FEATURES_FILE || name == TREES_FILE || name == TREES_INFO || name == BRUSH_FILE || name == BRUSH_INFO || name == "docs.json" || TILE_RE.matches(name) || EXTRA_RE.matches(name) || DOC_RE.matches(name)
        private val ID_RE = Regex("^[A-Za-z0-9_-]{1,64}$")
        private val SAFE_RE = Regex("^[A-Za-z0-9._ -]{1,120}$")
        fun validId(id: String?): Boolean = id != null && ID_RE.matches(id)
        fun safeName(s: String?): Boolean = s != null && SAFE_RE.matches(s) && !s.startsWith(".") && !s.contains("..")
        /** Add lines to a log. A line cut short when the phone went off in the middle of writing stays by itself: the next one is not glued to it (both would be lost). */
        fun addLines(f: File, lines: String) {
            val cut = f.length() > 0 && RandomAccessFile(f, "r").use { it.seek(f.length() - 1); it.read() != '\n'.code }
            FileOutputStream(f, true).use { it.write(((if (cut) "\n" else "") + lines).toByteArray(Charsets.UTF_8)) }
        }
        /** Replace a small file whole: written beside it first, so the phone going off half way leaves the old one. */
        fun replaceText(f: File, text: String) {
            val t = File(f.parentFile, f.name + ".tmp")
            FileOutputStream(t).use { it.write(text.toByteArray(Charsets.UTF_8)); it.fd.sync() }
            if (!t.renameTo(f)) throw IOException("could not write ${f.name}")
        }
        private val rng = SecureRandom()
        fun newId(): String {
            val b = ByteArray(6); rng.nextBytes(b)
            return b.joinToString("") { "%02x".format(it) }
        }
    }

    fun mapDir(id: String): File? = if (validId(id)) File(root, id).takeIf { it.isDirectory } else null
    fun exportDir(id: String): File? = mapDir(id)?.let { File(it, "export") }
    fun userDir(id: String): File? = mapDir(id)?.let { File(it, "user").apply { mkdirs() } }

    // ── Map list ────────────────────────────────────────────────────────────
    fun readInfo(id: String): JSONObject? = mapDir(id)?.let { d ->
        val f = File(d, "map.json")
        try { JSONObject(f.readText()) } catch (_: Exception) { null }
    }

    /** Change map.json (e.g. its project). */
    fun updateInfo(id: String, change: (JSONObject) -> Unit): Boolean = synchronized(this) {
        val info = readInfo(id) ?: return false
        change(info)
        writeInfo(id, info)
        true
    }

    private fun writeInfo(id: String, info: JSONObject) {
        val d = mapDir(id) ?: return
        replaceText(File(d, "map.json"), info.toString())
    }

    fun listMaps(): JSONArray {
        val out = mutableListOf<JSONObject>()
        root.listFiles()?.forEach { d ->
            if (!d.isDirectory || d.name.startsWith(".")) return@forEach
            val info = readInfo(d.name) ?: return@forEach
            info.put("size", dirSize(File(d, "export")))
            info.put("userSize", dirSize(File(d, "user")))
            info.put("logCount", countLines(File(d, "user/log.jsonl")))
            out.add(info)
        }
        out.sortByDescending { it.optLong("lastOpened", it.optLong("updatedAt", 0)) }
        return JSONArray(out)
    }

    fun touchOpened(id: String) {
        val info = readInfo(id) ?: return
        info.put("lastOpened", System.currentTimeMillis())
        writeInfo(id, info)
    }

    fun rename(id: String, name: String): Boolean {
        val info = readInfo(id) ?: return false
        info.put("name", name.trim().take(60))
        writeInfo(id, info)
        return true
    }

    fun delete(id: String): Boolean = mapDir(id)?.deleteRecursively() ?: false

    fun has(id: String, file: String): Boolean = exportDir(id)?.let { File(it, file).isFile } ?: false

    // ── Import ──────────────────────────────────────────────────────────────
    class Staged(val token: String, val dir: File, val name: String, val formatVersion: Int, val bytes: Long, val update: MapUpdate.Update? = null)

    /** Unzip an export into a staging folder. What fails leaves nothing behind; a full phone is said in plain words. */
    fun stage(input: InputStream, progress: (String, Int) -> Unit): Staged {
        val token = newId()
        val dir = File(staging, token).apply { deleteRecursively(); mkdirs() }
        try { return unpack(token, dir, input, progress) } catch (e: Exception) {
            val full = e is IOException && dir.usableSpace < 32L * 1024 * 1024
            dir.deleteRecursively()
            throw if (full) IOException("There is not enough free space on this phone. Unpacking a map needs about as much again as its file.") else e
        }
    }

    /** The data files of an export. Legacy exports that only carry the single-file viewer.html are unpacked from it. */
    private fun unpack(token: String, dir: File, input: InputStream, progress: (String, Int) -> Unit): Staged {
        val canonical = dir.canonicalPath + File.separator
        val seen = mutableSetOf<String>()
        var gotViewer = false
        ZipInputStream(BufferedInputStream(input, 1 shl 16)).use { zin ->
            var e: ZipEntry? = zin.nextEntry
            while (e != null) {
                if (!e.isDirectory) {
                    val base = e.name.replace('\\', '/').substringAfterLast('/')
                    val wanted = (isDataFile(base) || base == MapUpdate.UPDATE) && base != MapUpdate.VERSION_FILE && base !in seen
                    // viewer.html only when the sidecars it would stand in for
                    // have not turned up yet (exports before sidecars existed).
                    val legacy = base == "viewer.html" && !gotViewer &&
                            !("tex_sat.jpg" in seen && "caves.json" in seen && "terrain.glb" in seen)
                    if (wanted || legacy) {
                        val out = File(dir, base)
                        // Only known basenames are written, but check anyway (zip-slip).
                        require(out.canonicalPath.startsWith(canonical)) { "bad entry $base" }
                        progress("Unpacking $base", -1)
                        FileOutputStream(out).use { zin.copyTo(it, 1 shl 16) }
                        if (wanted) seen.add(base) else gotViewer = true
                    }
                }
                zin.closeEntry()
                e = zin.nextEntry
            }
        }
        // An update package (export_update.py): update.json and only the files that changed. Applied by applyUpdate().
        val uf = File(dir, MapUpdate.UPDATE)
        if (uf.isFile) {
            val u = try { MapUpdate.parseUpdate(uf.readText(Charsets.UTF_8)) } catch (e: MapUpdate.Refused) { dir.deleteRecursively(); throw IllegalArgumentException(e.message) }
            uf.delete(); File(dir, "viewer.html").delete()
            return Staged(token, dir, u.name, 0, dirSize(dir), u)
        }
        val viewer = File(dir, "viewer.html")
        if (viewer.isFile) {
            val missing = listOf("terrain.glb", "tex_sat.jpg", "caves.json").filter { it !in seen }
            if (missing.isNotEmpty()) {
                progress("Unpacking an older export (${missing.joinToString()})", -1)
                LegacyUnpack.unpack(viewer, dir, seen)
            }
            viewer.delete()
        }
        if (!File(dir, "terrain.glb").isFile && !File(dir, "caves.json").isFile) {
            dir.deleteRecursively()
            throw IllegalArgumentException("This zip is not a FLEX export (no terrain.glb or caves.json).")
        }
        if (!File(dir, "caves.json").isFile) File(dir, "caves.json").writeText("{\"surveys\":[]}")
        val (name, fv) = readMeta(File(dir, "caves.json"))
        return Staged(token, dir, name, fv, dirSize(dir))
    }

    fun stagedDir(token: String): File? = if (validId(token)) File(staging, token).takeIf { it.isDirectory } else null
    fun discard(token: String) { stagedDir(token)?.deleteRecursively() }

    /** Maps already on the phone with this export name. */
    fun matches(name: String): JSONArray {
        val out = JSONArray()
        if (name.isBlank()) return out
        root.listFiles()?.forEach { d ->
            if (!d.isDirectory || d.name.startsWith(".")) return@forEach
            val info = readInfo(d.name) ?: return@forEach
            if (info.optString("exportName").equals(name, ignoreCase = true) ||
                info.optString("name").equals(name, ignoreCase = true)) out.put(info)
        }
        return out
    }

    /** Move a staged export in: as a new map, or over an existing one's export
     *  (its notes, log and field surveys are kept). Returns the map id. */
    fun commit(staged: File, name: String, fv: Int, targetId: String?, author: String): String {
        val now = System.currentTimeMillis()
        val (exportName, _) = readMeta(File(staged, "caves.json"))
        if (targetId != null && mapDir(targetId) != null) {
            val ex = File(mapDir(targetId), "export")
            val old = File(mapDir(targetId), "export.old")
            old.deleteRecursively()
            if (ex.exists() && !ex.renameTo(old)) throw IllegalStateException("could not replace the old export")
            if (!staged.renameTo(ex)) { old.renameTo(ex); throw IllegalStateException("could not move the new export in") }
            old.deleteRecursively()
            val info = readInfo(targetId) ?: JSONObject().put("id", targetId).put("name", name)
            info.put("exportName", exportName).put("formatVersion", fv).put("updatedAt", now)
            putVersion(info, ex); info.remove("updatedFrom")
            writeInfo(targetId, info)
            appendLog(targetId, logEntry("map.update", author, JSONObject().put("export", exportName)))
            return targetId
        }
        var id = newId()
        while (File(root, id).exists()) id = newId()
        val d = File(root, id).apply { mkdirs() }
        if (!staged.renameTo(File(d, "export"))) { d.deleteRecursively(); throw IllegalStateException("could not move the export in") }
        File(d, "user").mkdirs()
        writeInfo(id, putVersion(JSONObject().put("id", id).put("name", name.ifBlank { "Map" })
            .put("exportName", exportName).put("formatVersion", fv)
            .put("importedAt", now).put("updatedAt", now), File(d, "export")))
        appendLog(id, logEntry("map.import", author, JSONObject().put("export", exportName)))
        return id
    }

    /** The map's identity from its manifest, into map.json: the id it keeps across exports and when it was exported. */
    private fun putVersion(info: JSONObject, exportDir: File): JSONObject {
        val m = MapUpdate.readManifest(exportDir)
        if (m != null) info.put("mapId", m.mapId).put("exported", m.exported) else { info.remove("mapId"); info.remove("exported") }
        return info
    }

    /** The map an update is for: by its id, else by its name; of several, the one that is the update's base.
     *  → (map id, null) or (null, why not, in plain words). */
    fun findForUpdate(u: MapUpdate.Update, targetId: String?): Pair<String?, String?> {
        val cands = ArrayList<String>()
        if (targetId != null && mapDir(targetId) != null) cands.add(targetId)
        else {
            val all = root.listFiles()?.filter { it.isDirectory && !it.name.startsWith(".") }?.mapNotNull { d -> readInfo(d.name)?.let { d.name to it } } ?: emptyList()
            all.filter { u.mapId.isNotBlank() && it.second.optString("mapId") == u.mapId }.forEach { cands.add(it.first) }
            if (cands.isEmpty()) all.filter { it.second.optString("exportName").equals(u.name, ignoreCase = true) || it.second.optString("name").equals(u.name, ignoreCase = true) }.forEach { cands.add(it.first) }
        }
        if (cands.isEmpty()) return null to MapUpdate.NO_MAP.format(u.name)
        var why: String? = null
        for (id in cands) {
            try { MapUpdate.check(File(mapDir(id), "export"), u); return id to null } catch (e: MapUpdate.Refused) { if (why == null || e.message != MapUpdate.NEEDS_FULL) why = e.message }
        }
        return null to why
    }

    /** Apply a staged update package to a map (MapUpdate.apply: built beside, every file checked, then swapped; a
     *  refusal changes nothing). What was added on the phone is untouched, as with a full update. */
    fun applyUpdate(staged: File, u: MapUpdate.Update, targetId: String, author: String): String {
        val ex = exportDir(targetId) ?: throw MapUpdate.Refused(MapUpdate.NO_MAP.format(u.name))
        val r = try { MapUpdate.apply(ex, staged, u) } finally { staged.deleteRecursively() }
        val info = readInfo(targetId) ?: JSONObject().put("id", targetId).put("name", u.name)
        info.put("updatedAt", System.currentTimeMillis()).put("exported", r.to).put("updatedFrom", r.from)
        if (u.mapId.isNotBlank()) info.put("mapId", u.mapId)
        if (File(ex, "caves.json").isFile) { val (en, fv) = readMeta(File(ex, "caves.json")); info.put("exportName", en).put("formatVersion", fv) }
        writeInfo(targetId, info)
        appendLog(targetId, logEntry("map.update", author, JSONObject().put("export", info.optString("exportName")).put("partial", true).put("from", r.from).put("to", r.to)
            .put("added", r.added).put("replaced", r.replaced).put("removed", r.removed).put("bytes", r.bytes)))
        return targetId
    }

    /** meta.name and meta.format_version from caves.json, read as a stream: a
     *  big cave set's caves.json is tens of MB, and meta is all we need. */
    fun readMeta(f: File): Pair<String, Int> {
        var name = ""; var fv = 1
        try {
            JsonReader(InputStreamReader(FileInputStream(f), Charsets.UTF_8)).use { r ->
                r.beginObject()
                while (r.hasNext()) {
                    if (r.nextName() == "meta" && r.peek() == JsonToken.BEGIN_OBJECT) {
                        r.beginObject()
                        while (r.hasNext()) {
                            when (r.nextName()) {
                                "name" -> if (r.peek() == JsonToken.STRING) name = r.nextString() else r.skipValue()
                                "format_version" -> if (r.peek() == JsonToken.NUMBER) fv = r.nextInt() else r.skipValue()
                                else -> r.skipValue()
                            }
                        }
                        r.endObject()
                    } else r.skipValue()
                }
            }
        } catch (_: Exception) { /* a name is a nicety */ }
        return name.trim() to fv
    }

    // ── Change log ──────────────────────────────────────────────────────────
    private val logLock = Any()

    fun logEntry(op: String, who: String, extra: JSONObject): JSONObject {
        extra.put("id", newId()).put("t", java.time.Instant.now().toString())
            .put("who", who.ifBlank { "?" }).put("op", op)
        return extra
    }

    fun appendLog(id: String, entry: JSONObject): Boolean = appendLogLine(id, entry.toString())

    fun appendLogLine(id: String, line: String): Boolean = synchronized(logLock) {
        val u = userDir(id) ?: return false
        // One entry per line: refuse anything that would break that.
        val clean = line.replace("\n", " ").replace("\r", " ")
        try { JSONObject(clean) } catch (_: Exception) { return false }
        addLines(File(u, "log.jsonl"), clean + "\n")
        true
    }

    fun readLog(id: String): String = synchronized(logLock) {
        val f = userDir(id)?.let { File(it, "log.jsonl") } ?: return ""
        if (f.isFile) f.readText(Charsets.UTF_8) else ""
    }

    // ── Sharing a map's log, tracks and pins ────────────────────────────────
    /** Zip the user part of a map (its log) plus map.json and anything the
     *  page passes in (tracks and pins live in the page's storage). */
    fun zipUserData(id: String, extras: Map<String, String>, out: File) {
        val d = mapDir(id) ?: throw IllegalArgumentException("no such map")
        ZipOutputStream(FileOutputStream(out)).use { z ->
            fun put(name: String, f: File) { z.putNextEntry(ZipEntry(name)); FileInputStream(f).use { it.copyTo(z) }; z.closeEntry() }
            File(d, "map.json").takeIf { it.isFile }?.let { put("map.json", it) }
            val u = File(d, "user")
            u.walkTopDown().filter { it.isFile }.forEach { put("user/" + it.relativeTo(u).path.replace('\\', '/'), it) }
            extras.forEach { (name, text) ->
                if (safeName(name)) { z.putNextEntry(ZipEntry(name)); z.write(text.toByteArray(Charsets.UTF_8)); z.closeEntry() }
            }
        }
    }

    // ── helpers ─────────────────────────────────────────────────────────────
    fun dirSize(d: File): Long = if (!d.exists()) 0 else d.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    private fun countLines(f: File): Int = if (!f.isFile) 0 else f.useLines { s -> s.count { it.isNotBlank() } }
}

/**
 * Exports made before the sidecar files existed carry everything inside the
 * single-file viewer.html: terrain, textures and walls as base64 string
 * constants, the survey data as a JSON literal. Read it once, as a stream (it
 * can be ~200 MB), and write each payload out as the file it stands for.
 */
object LegacyUnpack {
    private val B64 = linkedMapOf(
        "const TERRAIN_GLB_B64 = \"" to "terrain.glb",
        "const TERRAIN_TEX_B64 = \"" to "tex_sat.jpg",
        "const TERRAIN_HS_B64  = \"" to "tex_hs.jpg",
        "const TERRAIN_HS_B64 = \"" to "tex_hs.jpg",
        "const TERRAIN_WALLS_B64 = \"" to "walls.bin",
    )
    private val CAVES = listOf("window.CAVES_DATA = ", "const CAVES_DATA = ")

    fun unpack(viewer: File, outDir: File, have: Set<String>) {
        val markers = (B64.keys + CAVES).toList()
        val pos = IntArray(markers.size)
        // The first of each wins: the template's catch block assigns an empty
        // CAVES_DATA again further down, which must not overwrite the real one.
        val done = have.toMutableSet()
        BufferedReader(InputStreamReader(FileInputStream(viewer), Charsets.UTF_8), 1 shl 16).use { r ->
            while (true) {
                val c = r.read()
                if (c < 0) break
                for (k in markers.indices) {
                    val m = markers[k]
                    pos[k] = if (m[pos[k]].code == c) pos[k] + 1 else if (m[0].code == c) 1 else 0
                    if (pos[k] == m.length) {
                        pos.fill(0)
                        val target = B64[m] ?: "caves.json"
                        if (target in done) { if (target != "caves.json") skipTo(r, '"') }
                        else if (target == "caves.json") copyJson(r, File(outDir, target))
                        else decodeB64(r, File(outDir, target))
                        if (File(outDir, target).isFile) done.add(target)
                        break
                    }
                }
            }
        }
    }

    private fun skipTo(r: Reader, end: Char) { while (true) { val c = r.read(); if (c < 0 || c == end.code) return } }

    /** Base64 up to the closing quote → bytes. A "PLACEHOLDER_..." value means none. */
    private fun decodeB64(r: Reader, out: File) {
        val head = StringBuilder()
        while (head.length < 11) { val c = r.read(); if (c < 0 || c == '"'.code) break; head.append(c.toChar()) }
        if (head.startsWith("PLACEHOLDER") || head.length < 4) { if (head.length == 11) skipTo(r, '"'); return }
        val src = object : InputStream() {
            var i = 0; var done = false
            override fun read(): Int {
                if (i < head.length) return head[i++].code
                if (done) return -1
                val c = r.read()
                if (c < 0 || c == '"'.code) { done = true; return -1 }
                return c
            }
        }
        FileOutputStream(out).use { o -> Base64.getDecoder().wrap(src).copyTo(o, 1 shl 16) }
    }

    /** The JSON literal: everything up to "; }" at the end of its line (JSON
     *  can't hold a raw line break, so that can't occur inside it). */
    private fun copyJson(r: Reader, out: File) {
        FileOutputStream(out).bufferedWriter(Charsets.UTF_8).use { w ->
            val pend = StringBuilder()
            while (true) {
                val c = r.read()
                if (c < 0) { w.write(pend.toString()); return }
                pend.append(c.toChar())
                val n = pend.length
                if (n >= 4 && (c == '\n'.code || c == '\r'.code) && pend[n - 2] == '}' && pend[n - 3] == ' ' && pend[n - 4] == ';') {
                    w.write(pend.substring(0, n - 4)); return
                }
                if (n > 4096) { w.write(pend.substring(0, n - 4)); pend.delete(0, n - 4) }
            }
        }
    }
}
