package com.forgelab.xim.media

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.media3.common.C
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

// Blocking reads run on Media3's loader thread. Main/UI threads only deliver
// bounded authenticated bytes; there is no HTTP server, disk or player cache.
class RangeMailbox(private val emit: (String, Long, Int) -> Unit, private val cancelled: (String) -> Unit) {
  private data class Read(val length: Int, val future: CompletableFuture<ByteArray>)
  private val pending = mutableMapOf<String, Read>()
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var active = true
  fun read(start: Long, length: Int): ByteArray {
    if (Looper.myLooper() == Looper.getMainLooper()) throw IOException("Media read cannot block the UI")
    val id = UUID.randomUUID().toString()
    val request = Read(length, CompletableFuture())
    synchronized(pending) {
      if (!active || pending.size >= 2 || length !in 1..65536) throw IOException("Media reader unavailable")
      pending[id] = request
    }
    main.post { if (active) emit(id, start, length) }
    var delivered = false
    try {
      val bytes = request.future.get(35, TimeUnit.SECONDS)
      if (!active) { bytes.fill(0); throw IOException("Media reader closed") }
      delivered = true
      return bytes
    } catch (error: Exception) {
      throw IOException("Authenticated media range unavailable")
    } finally {
      synchronized(pending) { pending.remove(id) }
      request.future.cancel(false)
      if (!delivered) {
        main.post { cancelled(id) }
        try { request.future.getNow(null)?.fill(0) } catch (_: Exception) {}
      }
    }
  }
  fun respond(id: String, encoded: String?) {
    val request = synchronized(pending) { pending.remove(id) } ?: return
    var bytes: ByteArray? = null
    try {
      if (!active || encoded == null || encoded.length > 87384) throw IOException("Invalid media response")
      bytes = Base64.decode(encoded, Base64.NO_WRAP)
      if (bytes.size != request.length) throw IOException("Invalid media response length")
      if (request.future.complete(bytes)) bytes = null
    } catch (error: Exception) {
      request.future.completeExceptionally(IOException("Media range authentication failed"))
    } finally {
      bytes?.fill(0)
    }
  }
  fun close() {
    active = false
    val requests = synchronized(pending) { val values = pending.values.toList(); pending.clear(); values }
    for (request in requests) request.future.completeExceptionally(IOException("Media reader closed"))
  }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class AuthenticatedRangeSource(private val uri: Uri, private val size: Long, private val mailbox: RangeMailbox) : BaseDataSource(false) {
  private var position = 0L
  private var remaining = 0L
  private var opened = false
  private var buffered: ByteArray? = null
  private var consumed = 0
  override fun open(dataSpec: DataSpec): Long {
    transferInitializing(dataSpec)
    if (dataSpec.uri != uri || dataSpec.position < 0 || dataSpec.position > size || (dataSpec.length < 0 && dataSpec.length != C.LENGTH_UNSET.toLong()))
      throw IOException("Invalid encrypted media range")
    position = dataSpec.position
    remaining = if (dataSpec.length == C.LENGTH_UNSET.toLong()) size - position else minOf(dataSpec.length, size - position)
    opened = true
    transferStarted(dataSpec)
    return remaining
  }
  override fun read(target: ByteArray, offset: Int, length: Int): Int {
    if (!opened) throw IOException("Media reader closed")
    if (length == 0) return 0
    if (remaining == 0L) return C.RESULT_END_OF_INPUT
    var bytes = buffered
    if (bytes == null) {
      bytes = mailbox.read(position, minOf(65536L, remaining).toInt())
      buffered = bytes
      consumed = 0
    }
    val count = minOf(length, bytes.size - consumed, minOf(remaining, 65536L).toInt())
    bytes.copyInto(target, offset, consumed, consumed + count)
    bytes.fill(0, consumed, consumed + count)
    consumed += count
    position += count
    remaining -= count
    if (consumed == bytes.size) { buffered = null; consumed = 0 }
    bytesTransferred(count)
    return count
  }
  override fun getUri(): Uri = uri
  override fun close() {
    buffered?.fill(0); buffered = null; consumed = 0
    if (opened) { opened = false; transferEnded() }
  }
}
