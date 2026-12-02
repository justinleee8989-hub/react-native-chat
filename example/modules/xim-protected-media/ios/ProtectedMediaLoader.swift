import AVFoundation
import UniformTypeIdentifiers

// AVFoundation owns its decoding buffers. This loader holds only bounded,
// authenticated ranges in memory and never creates a plaintext cache/file.
final class ProtectedMediaLoader: NSObject, AVAssetResourceLoaderDelegate {
  struct Pending {
    let loading: AVAssetResourceLoadingRequest
    let offset: Int64
    let length: Int
    let timeout: DispatchWorkItem
  }
  private let size: Int64
  private let mime: String
  private let emit: (String, Int64, Int) -> Void
  private let cancelled: (String) -> Void
  private let failed: () -> Void
  private var active = true
  private var requests: [ObjectIdentifier: AVAssetResourceLoadingRequest] = [:]
  private var pending: [String: Pending] = [:]
  init(size: Int64, mime: String, emit: @escaping (String, Int64, Int) -> Void, cancelled: @escaping (String) -> Void, failed: @escaping () -> Void) {
    self.size = size; self.mime = mime; self.emit = emit; self.cancelled = cancelled; self.failed = failed
  }
  private var error: NSError { NSError(domain: "XimProtectedMedia", code: 1) }
  func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource loading: AVAssetResourceLoadingRequest) -> Bool {
    guard active, requests.count < 8 else { loading.finishLoading(with: error); return true }
    if let info = loading.contentInformationRequest {
      info.contentType = UTType(mimeType: mime)?.identifier ?? UTType.data.identifier
      info.contentLength = size
      info.isByteRangeAccessSupported = true
    }
    guard let data = loading.dataRequest else { loading.finishLoading(); return true }
    guard data.requestedOffset >= 0, data.requestedOffset <= size, data.requestedLength >= 0 else {
      loading.finishLoading(with: error); return true
    }
    requests[ObjectIdentifier(loading)] = loading
    pump()
    return true
  }
  func resourceLoader(_ loader: AVAssetResourceLoader, didCancel loading: AVAssetResourceLoadingRequest) {
    requests.removeValue(forKey: ObjectIdentifier(loading))
    for (id, item) in pending.filter({ $0.value.loading === loading }) {
      item.timeout.cancel(); pending.removeValue(forKey: id); cancelled(id)
    }
    pump()
  }
  private func pump() {
    guard active else { return }
    for loading in Array(requests.values) {
      if pending.count >= 2 { return }
      if pending.values.contains(where: { $0.loading === loading }) { continue }
      guard let data = loading.dataRequest else { continue }
      let start = max(data.requestedOffset, data.currentOffset)
      let end = data.requestsAllDataToEndOfResource ? size : data.requestedOffset + min(size - data.requestedOffset, Int64(data.requestedLength))
      if start >= end {
        requests.removeValue(forKey: ObjectIdentifier(loading)); loading.finishLoading(); continue
      }
      let length = Int(min(65536, end - start))
      let id = UUID().uuidString
      let timeout = DispatchWorkItem { [weak self] in self?.fail() }
      pending[id] = Pending(loading: loading, offset: start, length: length, timeout: timeout)
      DispatchQueue.main.asyncAfter(deadline: .now() + 35, execute: timeout)
      emit(id, start, length)
    }
  }
  func respond(_ id: String, _ encoded: String?) {
    guard active, let item = pending.removeValue(forKey: id) else { return }
    item.timeout.cancel()
    guard let encoded, encoded.utf8.count <= 87384, var data = Data(base64Encoded: encoded), data.count == item.length,
      let request = item.loading.dataRequest, max(request.currentOffset, request.requestedOffset) == item.offset else {
      fail(); return
    }
    request.respond(with: data)
    data.resetBytes(in: 0..<data.count)
    pump()
  }
  func close() {
    active = false
    let cancelledRequests = pending
    pending.removeAll()
    for (id, item) in cancelledRequests { item.timeout.cancel(); cancelled(id) }
    let old = Array(requests.values); requests.removeAll()
    for loading in old { loading.finishLoading(with: error) }
  }
  private func fail() { guard active else { return }; close(); failed() }
}
