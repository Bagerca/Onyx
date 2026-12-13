// plugins/onyx-saf/android/src/main/java/com/onyx/saf/ScopedStoragePlugin.kt
package com.onyx.saf

import android.app.Activity
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import android.util.Log
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.documentfile.provider.DocumentFile
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray
import java.io.IOException
import java.io.InputStream

/**
 * ONYX · Storage Access Framework.
 *
 * ОПТИМИЗАЦИЯ:
 * · listFiles — ОДИН курсор на каталог с проекцией всех колонок.
 * · readFile(offset,length) — частичное чтение головы под теги.
 * · getMetadataBatch — один вызов моста на батч, один retriever.
 * · persistPermissions — персистентные права на одиночные URI.
 *
 * НОВОЕ: renameFile — настоящее переименование документа через
 * DocumentsContract.renameDocument. Дерево, выбранное пользователем,
 * даёт write-доступ, поэтому переименование работает без доп. разрешений.
 */
@CapacitorPlugin(name = "ScopedStorage")
class ScopedStoragePlugin : Plugin() {

    companion object {
        private const val TAG = "OnyxSaf"
        private val CHILD_PROJECTION = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        )
    }

    private var treeLauncher: ActivityResultLauncher<Intent>? = null
    private var pendingTreeCall: PluginCall? = null

    override fun load() {
        try {
            treeLauncher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
                val call = pendingTreeCall
                pendingTreeCall = null
                if (call == null) return@registerForActivityResult
                if (result.resultCode != Activity.RESULT_OK) { call.reject("cancelled"); return@registerForActivityResult }
                val uri = result.data?.data
                if (uri == null) { call.reject("no_uri"); return@registerForActivityResult }
                val granted = (result.data?.flags ?: 0) and
                    (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                val take = if (granted != 0) granted
                    else Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                try {
                    context.contentResolver.takePersistableUriPermission(uri, take)
                    Log.i(TAG, "Персистентный доступ сохранён: $uri")
                } catch (e: Exception) { Log.w(TAG, "takePersistableUriPermission", e) }
                val name = try { DocumentFile.fromTreeUri(context, uri)?.name ?: "Music" } catch (e: Exception) { "Music" }
                Log.i(TAG, "Папка выбрана: $name")
                call.resolve(JSObject().put("uri", uri.toString()).put("name", name))
            }
        } catch (e: Exception) { Log.e(TAG, "registerForActivityResult не удался", e) }
    }

    override fun handleOnDestroy() {
        try { pendingTreeCall?.reject("destroyed") } catch (_: Exception) {}
        pendingTreeCall = null
    }

    @PluginMethod
    fun ping(call: PluginCall) { call.resolve(JSObject().put("pong", true)) }

    @PluginMethod
    fun openDocumentTree(call: PluginCall) {
        val launcher = treeLauncher
        if (launcher == null) { call.reject("launcher_unavailable"); return }
        if (pendingTreeCall != null) { call.reject("busy"); return }
        pendingTreeCall = call
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
            )
        }
        try { launcher.launch(intent) } catch (e: Exception) {
            pendingTreeCall = null
            Log.e(TAG, "openDocumentTree launch", e)
            call.reject(e.message ?: "launch_failed")
        }
    }

    /** Один курсор на каталог; fallback на DocumentFile при отказе провайдера. */
    @PluginMethod
    fun listFiles(call: PluginCall) {
        val uriStr = call.getString("uri")
        if (uriStr.isNullOrEmpty()) { call.reject("uri_required"); return }
        Thread {
            val started = System.currentTimeMillis()
            try {
                val uri = Uri.parse(uriStr)
                val files = try { listViaCursor(uri) } catch (e: Exception) {
                    Log.w(TAG, "cursor listFiles не удался, fallback DocumentFile: ${e.message}")
                    listViaDocumentFile(uri)
                }
                Log.i(TAG, "listFiles: ${files.length()} записей за ${System.currentTimeMillis() - started} мс")
                call.resolve(JSObject().put("files", files))
            } catch (e: Exception) {
                Log.e(TAG, "listFiles", e)
                call.reject(e.message ?: "list_failed")
            }
        }.start()
    }

    private fun listViaCursor(uri: Uri): JSONArray {
        val parentDoc = DocumentsContract.getDocumentId(uri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(uri, parentDoc)
        val out = JSONArray()
        context.contentResolver.query(childrenUri, CHILD_PROJECTION, null, null, null)?.use { c ->
            val iId = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val iName = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val iMime = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val iSize = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_SIZE)
            val iMtime = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
            while (c.moveToNext()) {
                val docId = c.getString(iId) ?: continue
                val mime = c.getString(iMime) ?: ""
                val childUri = DocumentsContract.buildDocumentUriUsingTree(uri, docId)
                out.put(
                    JSObject()
                        .put("name", c.getString(iName) ?: "")
                        .put("uri", childUri.toString())
                        .put("size", if (c.isNull(iSize)) 0L else c.getLong(iSize))
                        .put("lastModified", if (c.isNull(iMtime)) 0L else c.getLong(iMtime))
                        .put("isDirectory", mime == DocumentsContract.Document.MIME_TYPE_DIR)
                        .put("mime", mime)
                )
            }
        } ?: throw IOException("cursor_null")
        return out
    }

    private fun listViaDocumentFile(uri: Uri): JSONArray {
        val doc = (
            if (DocumentsContract.isTreeUri(uri)) DocumentFile.fromTreeUri(context, uri)
            else DocumentFile.fromSingleUri(context, uri)
        ) ?: throw IOException("not_found")
        if (!doc.exists()) throw IOException("not_found")
        val out = JSONArray()
        for (f in doc.listFiles()) {
            out.put(
                JSObject()
                    .put("name", f.name ?: "")
                    .put("uri", f.uri.toString())
                    .put("size", f.length())
                    .put("lastModified", f.lastModified())
                    .put("isDirectory", f.isDirectory)
                    .put("mime", f.type ?: "")
            )
        }
        return out
    }

    /** Чтение файла; offset/length — частичное чтение (голова под теги). */
    @PluginMethod
    fun readFile(call: PluginCall) {
        val uriStr = call.getString("uri")
        if (uriStr.isNullOrEmpty()) { call.reject("uri_required"); return }
        val offset = call.getInt("offset", 0) ?: 0
        val length = call.getInt("length", -1) ?: -1
        Thread {
            try {
                val bytes = context.contentResolver.openInputStream(Uri.parse(uriStr))?.use { input ->
                    if (offset > 0) {
                        var skipped = 0L
                        while (skipped < offset) {
                            val s = input.skip(offset - skipped)
                            if (s <= 0) break
                            skipped += s
                        }
                    }
                    if (length > 0) readUpTo(input, length) else input.readBytes()
                } ?: throw IOException("input_stream_null")
                call.resolve(JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)).put("size", bytes.size))
            } catch (e: Exception) {
                Log.e(TAG, "readFile", e)
                call.reject(e.message ?: "read_failed")
            }
        }.start()
    }

    private fun readUpTo(input: InputStream, max: Int): ByteArray {
        val buf = ByteArray(max)
        var total = 0
        while (total < max) {
            val n = input.read(buf, total, max - total)
            if (n <= 0) break
            total += n
        }
        return if (total == max) buf else buf.copyOf(total)
    }

    @PluginMethod
    fun persistPermissions(call: PluginCall) {
        val arr = call.getArray("uris") ?: JSArray()
        var ok = 0
        for (i in 0 until arr.length()) {
            val s = arr.getString(i) ?: continue
            try {
                context.contentResolver.takePersistableUriPermission(Uri.parse(s), Intent.FLAG_GRANT_READ_URI_PERMISSION)
                ok++
            } catch (e: Exception) { Log.w(TAG, "persistPermissions: $s", e) }
        }
        Log.i(TAG, "persistPermissions: $ok/${arr.length()}")
        call.resolve(JSObject().put("persisted", ok))
    }

    /** Метаданные одного файла (по умолчанию с обложкой — для ленивой загрузки). */
    @PluginMethod
    fun getMetadata(call: PluginCall) {
        val uriStr = call.getString("uri")
        if (uriStr.isNullOrEmpty()) { call.reject("uri_required"); return }
        val wantPicture = call.getBoolean("picture", true) ?: true
        Thread {
            val r = MediaMetadataRetriever()
            try {
                val obj = readMeta(r, Uri.parse(uriStr), wantPicture)
                obj.put("uri", uriStr).put("ok", true)
                call.resolve(obj)
            } catch (e: Exception) {
                Log.w(TAG, "getMetadata", e)
                call.reject(e.message ?: "metadata_failed")
            } finally { try { r.release() } catch (_: Exception) {} }
        }.start()
    }

    /** Батч: один вызов моста, один retriever, без обложек по умолчанию. */
    @PluginMethod
    fun getMetadataBatch(call: PluginCall) {
        val arr = call.getArray("uris") ?: JSArray()
        val wantPicture = call.getBoolean("picture", false) ?: false
        Thread {
            val started = System.currentTimeMillis()
            val items = JSONArray()
            val r = MediaMetadataRetriever()
            try {
                for (i in 0 until arr.length()) {
                    val s = arr.getString(i) ?: continue
                    val obj = try { readMeta(r, Uri.parse(s), wantPicture).put("ok", true) }
                    catch (e: Exception) { JSObject().put("ok", false).put("error", e.message ?: "failed") }
                    obj.put("uri", s)
                    items.put(obj)
                }
            } finally { try { r.release() } catch (_: Exception) {} }
            Log.i(TAG, "getMetadataBatch: ${items.length()} за ${System.currentTimeMillis() - started} мс")
            call.resolve(JSObject().put("items", items))
        }.start()
    }

    private fun readMeta(r: MediaMetadataRetriever, uri: Uri, wantPicture: Boolean): JSObject {
        r.setDataSource(context, uri)
        val dur = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        val obj = JSObject()
        obj.put("duration", (dur?.toLongOrNull() ?: 0L) / 1000.0)
        obj.put("title", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE) ?: "")
        obj.put("artist", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST) ?: "")
        obj.put("album", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM) ?: "")
        obj.put("year", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE) ?: "")
        obj.put("genre", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE) ?: "")
        if (wantPicture) {
            val pic = r.embeddedPicture
            if (pic != null && pic.isNotEmpty()) {
                obj.put("picture", Base64.encodeToString(pic, Base64.NO_WRAP))
                obj.put("pictureMime", "image/jpeg")
            }
        }
        return obj
    }

    @PluginMethod
    fun writeFile(call: PluginCall) {
        val uriStr = call.getString("uri")
        val data = call.getString("data")
        if (uriStr.isNullOrEmpty() || data == null) { call.reject("uri_and_data_required"); return }
        Thread {
            try {
                val bytes = Base64.decode(data, Base64.DEFAULT)
                context.contentResolver.openOutputStream(Uri.parse(uriStr), "wt")?.use { it.write(bytes) }
                    ?: throw IOException("output_stream_null")
                Log.i(TAG, "writeFile: ${bytes.size} Б → $uriStr")
                call.resolve(JSObject().put("size", bytes.size))
            } catch (e: Exception) {
                Log.e(TAG, "writeFile", e)
                call.reject(e.message ?: "write_failed")
            }
        }.start()
    }

    @PluginMethod
    fun createFile(call: PluginCall) {
        val treeStr = call.getString("treeUri") ?: call.getString("uri")
        val name = call.getString("name") ?: "file"
        val mime = call.getString("mimeType", "application/octet-stream") ?: "application/octet-stream"
        val data = call.getString("data")
        if (treeStr.isNullOrEmpty()) { call.reject("tree_required"); return }
        Thread {
            try {
                val tree = DocumentFile.fromTreeUri(context, Uri.parse(treeStr)) ?: throw IOException("tree_null")
                var file = tree.findFile(name)
                if (file == null) file = tree.createFile(mime, name) ?: throw IOException("create_failed")
                if (!data.isNullOrEmpty()) {
                    val bytes = Base64.decode(data, Base64.DEFAULT)
                    context.contentResolver.openOutputStream(file.uri, "wt")?.use { it.write(bytes) }
                }
                Log.i(TAG, "createFile: ${file.name} (${file.uri})")
                call.resolve(JSObject().put("uri", file.uri.toString()).put("name", file.name ?: name))
            } catch (e: Exception) {
                Log.e(TAG, "createFile", e)
                call.reject(e.message ?: "create_failed")
            }
        }.start()
    }

    /**
     * Настоящее переименование файла на диске.
     * renameDocument меняет DISPLAY_NAME документа; провайдер может
     * вернуть новый Uri (docId зависит от имени) — он возвращается в JS,
     * чтобы индекс и очередь плеера ссылались на актуальный документ.
     */
    @PluginMethod
    fun renameFile(call: PluginCall) {
        val uriStr = call.getString("uri")
        val name = call.getString("name")
        if (uriStr.isNullOrEmpty() || name.isNullOrEmpty()) { call.reject("uri_and_name_required"); return }
        Thread {
            try {
                val uri = Uri.parse(uriStr)
                val newUri = DocumentsContract.renameDocument(context.contentResolver, uri, name)
                    ?: throw IOException("rename_returned_null")
                Log.i(TAG, "renameFile: $name → $newUri")
                call.resolve(JSObject().put("uri", newUri.toString()).put("name", name))
            } catch (e: Exception) {
                Log.e(TAG, "renameFile", e)
                call.reject(e.message ?: "rename_failed")
            }
        }.start()
    }
}