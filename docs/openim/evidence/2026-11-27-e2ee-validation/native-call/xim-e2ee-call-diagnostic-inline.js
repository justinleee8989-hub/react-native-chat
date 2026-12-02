// QA-only module-local observer. Delegates product calls unchanged and retains
// no credentials, key material, track identifiers, SDP or frame contents.
const qaOriginalCreateNativeCallEncryption = createNativeCallEncryption;
createNativeCallEncryption = function () {
  const target = qaOriginalCreateNativeCallEncryption();
  let timer, pending = false, stopped = false, samples = 0;
  const log = value => console.info('[XIM QA call]', JSON.stringify(value));
  const start = target.start;
  target.start = async function (room, input) {
    await start(room, input);
    log({event:'started', encrypted:room.isE2EEEnabled === true});
    const sample = async () => {
      if (pending || stopped || samples >= 180) return;
      pending = true;
      try {
        const rows = [];
        for (const participant of [room.localParticipant, ...room.remoteParticipants.values()]) {
          for (const publication of participant.trackPublications.values()) {
            const track = publication.track;
            if (!track || typeof track.getRTCStatsReport !== 'function') continue;
            const stats = await track.getRTCStatsReport();
            if (!stats) continue;
            for (const stat of stats.values()) {
              if (!['inbound-rtp','outbound-rtp'].includes(stat.type)) continue;
              const row = {type:stat.type, kind:stat.kind || stat.mediaType};
              for (const key of ['bytesReceived','bytesSent','framesDecoded','totalAudioEnergy','totalSamplesReceived','concealedSamples'])
                if (typeof stat[key] === 'number' && Number.isFinite(stat[key])) row[key] = stat[key];
              rows.push(row);
            }
          }
        }
        if (!stopped) log({event:'sample', sequence:++samples, encrypted:room.isE2EEEnabled === true, connected:room.state === 'connected', media:rows});
      } catch (_) { if (!stopped) log({event:'sample-error'}); }
      finally { pending = false; }
    };
    timer = setInterval(sample, 1000);
    void sample();
  };
  const close = target.close;
  target.close = function () {
    stopped = true;
    clearInterval(timer);
    return close().then(value => { log({event:'closed'}); return value; });
  };
  return target;
};
exports.createNativeCallEncryption = createNativeCallEncryption;
